import AdmZip from 'adm-zip';
import path from 'path';
import { htmlToMarkdown, countWords, decodeHtmlEntities } from './html-to-markdown';
import { normalizeText, type LanguageConfig } from './languages';

export interface EpubChapter {
  title: string;
  markdown: string;
  wordCount: number;
}

export interface ParsedEpub {
  title: string;
  author: string;
  chapters: EpubChapter[];
}

// Bound decompression so a zip bomb (a tiny archive that inflates to gigabytes)
// can't exhaust memory when we call getData()/readAsText() below. We check the
// declared uncompressed sizes from the central directory before inflating.
const MAX_ENTRIES = 5000;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB

/**
 * `pack` is the language the chapters will be imported as. It only affects
 * `wordCount` (#289 4.6): an unspaced-CJK EPUB counts segmenter tokens, every
 * other script keeps the whitespace count. Omitting it gives the spaced count.
 */
export function parseEpub(buffer: Buffer, pack?: LanguageConfig): ParsedEpub {
  const zip = new AdmZip(buffer);

  const entries = zip.getEntries();
  if (entries.length > MAX_ENTRIES) {
    throw new Error('EPUB has too many entries');
  }
  let declaredBytes = 0;
  for (const entry of entries) {
    declaredBytes += entry.header.size;
    if (declaredBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('EPUB content exceeds the size limit');
    }
  }

  const containerXml = zip.readAsText('META-INF/container.xml');
  const opfPathMatch = containerXml.match(/full-path="([^"]+)"/);
  if (!opfPathMatch) {
    throw new Error('Could not find OPF file path in container.xml');
  }
  const opfPath = opfPathMatch[1];
  const opfDir = path.dirname(opfPath);

  const opfXml = zip.readAsText(opfPath);

  // Text ingress (#289): chapter markdown is normalized inside htmlToMarkdown;
  // metadata and TOC titles come straight from the XML, so normalize here.
  const title = normalizeText(
    extractTag(opfXml, 'dc:title') || extractTag(opfXml, 'title') || 'Untitled',
  );
  const author = normalizeText(
    extractTag(opfXml, 'dc:creator') || extractTag(opfXml, 'creator') || 'Unknown',
  );

  const manifest = new Map<string, string>();
  const manifestRegex =
    /<item\s+[^>]*id="([^"]+)"[^>]*href="([^"]+)"[^>]*(?:media-type="([^"]+)")?[^>]*\/?>/g;
  let match;
  while ((match = manifestRegex.exec(opfXml)) !== null) {
    manifest.set(match[1], match[2]);
  }

  const manifestRegex2 = /<item\s+[^>]*href="([^"]+)"[^>]*id="([^"]+)"[^>]*\/?>/g;
  while ((match = manifestRegex2.exec(opfXml)) !== null) {
    if (!manifest.has(match[2])) {
      manifest.set(match[2], match[1]);
    }
  }

  const spineItemRefs: string[] = [];
  const spineRegex = /<itemref\s+[^>]*idref="([^"]+)"[^>]*\/?>/g;
  while ((match = spineRegex.exec(opfXml)) !== null) {
    spineItemRefs.push(match[1]);
  }

  const chapters: EpubChapter[] = [];
  const tocTitles = parseToc(zip, opfXml, manifest, opfDir);

  for (const itemRef of spineItemRefs) {
    const href = manifest.get(itemRef);
    if (!href) continue;

    const entry = findEntry(zip, opfDir, href);
    if (!entry) continue;

    const xhtml = entry.getData().toString('utf-8');

    const bodyMatch = xhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const bodyHtml = bodyMatch ? bodyMatch[1] : xhtml;

    const markdown = htmlToMarkdown(bodyHtml).trim();
    if (!markdown || markdown.length < 10) continue;

    const headingMatch = markdown.match(/^#+\s+(.+)$/m);
    const tocTitle = tocTitles.get(entry.entryName);
    const chapterTitle = normalizeText(
      tocTitle || headingMatch?.[1] || `Chapter ${chapters.length + 1}`,
    );

    chapters.push({ title: chapterTitle, markdown, wordCount: countWords(markdown, pack) });
  }

  return { title, author, chapters };
}

function decodeUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** Finds the zip entry an href points to. `dir` is the folder of the file with the href. */
function findEntry(zip: AdmZip, dir: string, href: string) {
  // An href is a URL in an XML attribute. Some EPUBs name the file itself with the encoded URL.
  const url = decodeHtmlEntities(href);
  const names = [url, url.split('#')[0]].flatMap((name) => [decodeUrl(name), name]);
  for (const name of [...names.map((name) => path.posix.join(dir, name)), ...names]) {
    const entry = zip.getEntry(name);
    if (entry) return entry;
  }
  return null;
}

function extractTag(xml: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}[^>]*>([^<]+)</${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}

function parseToc(
  zip: AdmZip,
  opfXml: string,
  manifest: Map<string, string>,
  opfDir: string,
): Map<string, string> {
  const titles = new Map<string, string>();

  const ncxMatch =
    opfXml.match(/<item[^>]*id="ncx"[^>]*href="([^"]+)"[^>]*\/?>/i) ||
    opfXml.match(/<item[^>]*href="([^"]+)"[^>]*id="ncx"[^>]*\/?>/i) ||
    opfXml.match(
      /<item[^>]*media-type="application\/x-dtbncx\+xml"[^>]*href="([^"]+)"[^>]*\/?>/i,
    ) ||
    opfXml.match(/<item[^>]*href="([^"]+)"[^>]*media-type="application\/x-dtbncx\+xml"[^>]*\/?>/i);

  if (ncxMatch) {
    const ncxEntry = findEntry(zip, opfDir, ncxMatch[1]);
    if (ncxEntry) {
      const ncxXml = ncxEntry.getData().toString('utf-8');
      const navPointRegex =
        /<navPoint[^>]*>[\s\S]*?<text>([^<]+)<\/text>[\s\S]*?<content\s+src="([^"]+)"[\s\S]*?<\/navPoint>/g;
      let match;
      while ((match = navPointRegex.exec(ncxXml)) !== null) {
        const entry = findEntry(zip, path.posix.dirname(ncxEntry.entryName), match[2]);
        if (entry) titles.set(entry.entryName, match[1].trim());
      }
    }
  }

  if (titles.size === 0) {
    const navMatch =
      opfXml.match(/<item[^>]*properties="nav"[^>]*href="([^"]+)"[^>]*\/?>/i) ||
      opfXml.match(/<item[^>]*href="([^"]+)"[^>]*properties="nav"[^>]*\/?>/i);

    if (navMatch) {
      const navEntry = findEntry(zip, opfDir, navMatch[1]);
      if (navEntry) {
        const navHtml = navEntry.getData().toString('utf-8');
        const linkRegex = /<a\s+[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g;
        let match;
        while ((match = linkRegex.exec(navHtml)) !== null) {
          const entry = findEntry(zip, path.posix.dirname(navEntry.entryName), match[1]);
          if (entry) titles.set(entry.entryName, match[2].trim());
        }
      }
    }
  }

  return titles;
}
