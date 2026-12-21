import { Hono, type Context } from 'hono';
import { isIP } from 'net';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { htmlToMarkdown, countWords, dropRubyAnnotations } from '../lib/html-to-markdown';
import { safeFetch, readBodyCapped, SsrfError } from '../lib/safe-fetch';
import { config, type TrustedProxy } from '../lib/config';
import { getCurrentUserId } from '../lib/user';
import { getActiveLanguageConfig } from '../lib/active-language';
import { extractionBurstLimiter, type ExtractionBurstLimiter } from '../lib/rate-limit';

// Cap the fetched page so a hostile/huge response can't exhaust memory.
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB
// Extracted markdown is posted back through the ordinary lesson JSON route,
// whose API-wide ingress ceiling is 8 MiB. Keep enough headroom for JSON
// escaping plus title/author metadata so a successful extraction is always
// saveable at the transport layer (Free's smaller lesson entitlement remains
// the product boundary).
export const MAX_EXTRACTED_MARKDOWN_BYTES = 3 * 1024 * 1024;

export function extractedMarkdownFitsIngress(markdown: string): boolean {
  return Buffer.byteLength(markdown, 'utf8') <= MAX_EXTRACTED_MARKDOWN_BYTES;
}

interface ExtractUrlRouteDeps {
  rateLimiter: ExtractionBurstLimiter;
  enforceRateLimit: boolean;
  trustedProxy: TrustedProxy;
  fetchPage?: typeof safeFetch;
  readPageBody?: typeof readBodyCapped;
}

function firstValidIp(value: string | undefined): string | null {
  if (!value) return null;
  for (const part of value.split(',')) {
    const candidate = part.trim();
    if (isIP(candidate)) return candidate;
  }
  return null;
}

function clientIp(c: Context, trustedProxy: TrustedProxy): string | null {
  // Never trust generic forwarding headers without a known proxy chain: the
  // leftmost X-Forwarded-For value is client-controlled behind a normal ALB.
  // Cloudflare strips/replaces CF-Connecting-IP before forwarding through a
  // declared Tunnel topology, so that header is authoritative only there.
  if (trustedProxy !== 'cloudflare') return null;
  return firstValidIp(c.req.header('cf-connecting-ip'));
}

export function makeExtractUrlRoutes({
  rateLimiter,
  enforceRateLimit,
  trustedProxy,
  fetchPage = safeFetch,
  readPageBody = readBodyCapped,
}: ExtractUrlRouteDeps): Hono {
  const app = new Hono();

  // POST /api/extract-url — fetch a URL and extract its readable article as markdown.
  app.post('/', async (c) => {
    const userId = getCurrentUserId(c);
    if (enforceRateLimit && !rateLimiter.tryConsume(userId, clientIp(c, trustedProxy))) {
      c.header('Retry-After', '60');
      return c.json({ error: 'rate_limited', retryAfterSeconds: 60 }, 429);
    }

    try {
      const { url } = await c.req.json();

      if (!url || typeof url !== 'string') {
        return c.json({ error: 'URL is required', code: 'INVALID_URL' }, 400);
      }

      let html: string;
      try {
        // safeFetch enforces http(s) + blocks internal/metadata addresses (SSRF)
        // and re-validates every redirect hop. The 15s deadline bounds the whole
        // redirect chain.
        const response = await fetchPage(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5,af;q=0.3',
          },
          signal: AbortSignal.timeout(15000),
          maxRedirects: 5,
        });

        if (!response.ok) {
          return c.json(
            { error: `Could not fetch the page (HTTP ${response.status})`, code: 'FETCH_FAILED' },
            400,
          );
        }

        const bytes = await readPageBody(response, MAX_RESPONSE_BYTES);
        // Decode using the declared charset, falling back to UTF-8 for an absent
        // or unrecognised label (TextDecoder throws on an unknown encoding).
        const contentType = response.headers.get('content-type') || '';
        const charset =
          contentType
            .match(/charset=([^;]+)/i)?.[1]
            .trim()
            .toLowerCase() || 'utf-8';
        try {
          html = new TextDecoder(charset).decode(bytes);
        } catch {
          html = new TextDecoder('utf-8').decode(bytes);
        }
      } catch (error) {
        if (error instanceof SsrfError) {
          return c.json({ error: 'Please enter a valid, public URL.', code: 'INVALID_URL' }, 400);
        }
        const message = error instanceof Error ? error.message : 'Unknown error';
        if (message.includes('too large')) {
          return c.json({ error: 'That page is too large to import.', code: 'FETCH_FAILED' }, 400);
        }
        if (message.includes('timeout') || message.includes('aborted')) {
          return c.json(
            { error: 'Request timed out. The page took too long to load.', code: 'FETCH_FAILED' },
            400,
          );
        }
        return c.json(
          { error: 'Could not fetch the page. Check the URL and try again.', code: 'FETCH_FAILED' },
          400,
        );
      }

      const hostname = (() => {
        try {
          return new URL(url).hostname;
        } catch {
          return '';
        }
      })();

      const { document } = parseHTML(html);
      // Before Readability, so neither the content nor the excerpt keeps a reading.
      dropRubyAnnotations(document);
      const reader = new Readability(document as unknown as Document, {
        serializer(node) {
          const article = node as Element;
          for (const link of article.querySelectorAll('a')) {
            link.replaceWith(...link.childNodes);
          }
          return article.innerHTML;
        },
      });
      const article = reader.parse();

      if (!article || !article.content) {
        return c.json(
          { error: 'No readable content found on this page.', code: 'NO_CONTENT' },
          400,
        );
      }

      const markdownContent = htmlToMarkdown(article.content);
      if (!markdownContent.trim()) {
        return c.json(
          { error: 'No readable content found on this page.', code: 'NO_CONTENT' },
          400,
        );
      }
      if (!extractedMarkdownFitsIngress(markdownContent)) {
        return c.json({ error: 'That article is too large to import.', code: 'FETCH_FAILED' }, 400);
      }

      let author = article.byline || null;
      if (!author) {
        const authorMeta = document.querySelector('meta[name="author"]');
        if (authorMeta) {
          author = authorMeta.getAttribute('content');
        }
      }
      if (author) {
        author = author.replace(/^by\s+/i, '').trim();
      }

      return c.json({
        title: article.title || hostname,
        author,
        content: markdownContent,
        siteName: article.siteName || hostname,
        excerpt: article.excerpt || null,
        // Preview count for the import modal: the article is about to become a
        // lesson in the user's active language, so count it as that pack.
        wordCount: countWords(markdownContent, getActiveLanguageConfig(userId)),
      });
    } catch (error) {
      console.error('Error extracting article:', error);
      return c.json(
        { error: 'Failed to extract article content.', code: 'EXTRACTION_FAILED' },
        500,
      );
    }
  });

  return app;
}

export default makeExtractUrlRoutes({
  rateLimiter: extractionBurstLimiter,
  // Existing self-hosters remain unlimited. Managed cloud instances bound
  // network/DOM work even if an attacker rotates accounts or source IPs.
  enforceRateLimit: config.mode === 'cloud',
  trustedProxy: config.trustedProxy,
});
