import { describe, test, expect } from 'bun:test';
import AdmZip from 'adm-zip';
import { parseEpub } from './epub-parser';

describe('parseEpub DoS guards', () => {
  test('rejects an archive with too many entries (zip-bomb guard)', () => {
    const zip = new AdmZip();
    for (let i = 0; i < 5001; i++) zip.addFile(`f${i}.txt`, Buffer.from('x'));
    expect(() => parseEpub(zip.toBuffer())).toThrow('too many entries');
  });
});

/** A one-chapter EPUB whose chapter body is `body`. */
function epubWithBody(body: string): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    ),
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      '<package><metadata><dc:title>Ruby</dc:title></metadata>' +
        '<manifest><item id="ch1" href="ch1.xhtml"/></manifest>' +
        '<spine><itemref idref="ch1"/></spine></package>',
    ),
  );
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(`<html><body>${body}</body></html>`));
  return zip.toBuffer();
}

// parseEpub drops a chapter under 10 characters, so text lost from a short
// chapter would drop the whole chapter and hide the loss. Each body ends with this.
const PAD = '<p>これは十文字以上ある段落です。</p>';
const PAD_TEXT = '\n\nこれは十文字以上ある段落です。';
const chapterMarkdown = (body: string) =>
  parseEpub(epubWithBody(body + PAD)).chapters.map((chapter) => chapter.markdown);

describe('parseEpub ruby', () => {
  test('keeps the base text and drops the furigana', () => {
    const { chapters } = parseEpub(
      epubWithBody(
        '<p><ruby>試験<rt>しけん</rt></ruby>の<ruby>文章<rt>ぶんしょう</rt></ruby>を' +
          '<ruby>毎日<rp>(</rp><rt>まいにち</rt><rp>)</rp></ruby>' +
          '<ruby>読<rt>よ</rt></ruby>む。</p>',
      ),
    );
    expect(chapters.map((chapter) => chapter.markdown)).toEqual(['試験の文章を毎日読む。']);
  });

  test('keeps the text after an omitted </rt>', () => {
    const markdown = chapterMarkdown(
      '<p><ruby>漢<rt>かん</ruby><ruby>字<rt>じ</ruby>を読む。</p>' +
        '<p>本文本文。<ruby>本<rt>ほん</rt></ruby>です。</p>',
    );
    expect(markdown).toEqual(['漢字を読む。\n\n本文本文。本です。' + PAD_TEXT]);
  });

  test('keeps the text after a self-closing <rp/>', () => {
    const markdown = chapterMarkdown(
      '<p><ruby>漢<rp/><rt>かん</rt><rp/></ruby>字を読む。</p>' +
        '<p><ruby>本<rp>(</rp><rt>ほん</rt><rp>)</rp></ruby>です。</p>',
    );
    expect(markdown).toEqual(['漢字を読む。\n\n本です。' + PAD_TEXT]);
  });

  test('drops an <rtc> reading', () => {
    const markdown = chapterMarkdown('<p><ruby>漢字<rtc>かんじ</rtc></ruby>を読む。</p>');
    expect(markdown).toEqual(['漢字を読む。' + PAD_TEXT]);
  });
});

describe('parseEpub hrefs', () => {
  const epub = (files: Record<string, string>) => {
    const zip = new AdmZip();
    for (const [name, text] of Object.entries(files)) zip.addFile(name, Buffer.from(text));
    return parseEpub(zip.toBuffer()).chapters.map(({ title, markdown }) => [title, markdown]);
  };

  test.each([
    ['percent-encoded', 'Chapter 1é.xhtml', 'Chapter%201%C3%A9.xhtml'],
    ['holding an XML entity', 'Q&A.xhtml', 'Q&amp;A.xhtml'],
    ['holding a numeric entity', "Don't.xhtml", 'Don&#39;t.xhtml'],
    ['naming a file with a literal %20', 'ch%201.xhtml', 'ch%201.xhtml'],
    ['holding a bare percent sign', '100%.xhtml', '100%.xhtml'],
  ])('keeps a chapter with an href %s', (_, file, href) => {
    const chapters = epub({
      'META-INF/container.xml': '<rootfile full-path="OEBPS/content.opf"/>',
      'OEBPS/content.opf':
        '<manifest><item id="ncx" href="my%20toc.ncx"/>' +
        `<item id="ch1" href="${href}"/><item id="ch2" href="ch2.xhtml"/></manifest>` +
        '<spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>',
      'OEBPS/my toc.ncx':
        `<navPoint><text>The storm</text><content src="${href}#top"/></navPoint>` +
        '<navPoint><text>The calm</text><content src="ch2.xhtml"/></navPoint>',
      [`OEBPS/${file}`]: '<body><p>The first chapter.</p></body>',
      'OEBPS/ch2.xhtml': '<body><p>The second chapter.</p></body>',
    });
    expect(chapters).toEqual([
      ['The storm', 'The first chapter.'],
      ['The calm', 'The second chapter.'],
    ]);
  });

  test('matches the links of an EPUB 3 nav document, encoded or not', () => {
    const chapters = epub({
      'META-INF/container.xml': '<rootfile full-path="content.opf"/>',
      'content.opf':
        '<manifest><item properties="nav" id="nav" href="my%20nav.xhtml"/>' +
        '<item id="ch1" href="ch%201.xhtml"/><item id="ch2" href="ch%202.xhtml"/></manifest>' +
        '<spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>',
      'my nav.xhtml':
        '<nav><a href="ch%201.xhtml">The storm</a><a href="ch 2.xhtml">The calm</a></nav>',
      'ch 1.xhtml': '<body><p>The first chapter.</p></body>',
      'ch 2.xhtml': '<body><p>The second chapter.</p></body>',
    });
    expect(chapters).toEqual([
      ['The storm', 'The first chapter.'],
      ['The calm', 'The second chapter.'],
    ]);
  });

  test.each([
    ['NCX', 'id="ncx"', '<navPoint><text>The storm</text><content src="../ch1.xhtml"/></navPoint>'],
    ['nav document', 'properties="nav"', '<nav><a href="../ch1.xhtml">The storm</a></nav>'],
  ])('matches the links of an %s in its own folder', (_, attribute, toc) => {
    const chapters = epub({
      'META-INF/container.xml': '<rootfile full-path="OEBPS/content.opf"/>',
      'OEBPS/content.opf':
        `<manifest><item ${attribute} href="Navigation/my%20toc.xml"/>` +
        '<item id="ch1" href="ch1.xhtml"/></manifest><spine><itemref idref="ch1"/></spine>',
      'OEBPS/Navigation/my toc.xml': toc,
      'OEBPS/ch1.xhtml': '<body><p>The first chapter.</p></body>',
    });
    expect(chapters).toEqual([['The storm', 'The first chapter.']]);
  });

  test('prefers a file next to the OPF over one in the archive root', () => {
    const chapters = epub({
      'META-INF/container.xml': '<rootfile full-path="OEBPS/content.opf"/>',
      'OEBPS/content.opf':
        '<manifest><item id="ch1" href="ch%201.xhtml"/></manifest><spine><itemref idref="ch1"/></spine>',
      'OEBPS/ch%201.xhtml': '<body><p>The right chapter.</p></body>',
      'ch 1.xhtml': '<body><p>The wrong chapter.</p></body>',
    });
    expect(chapters).toEqual([['Chapter 1', 'The right chapter.']]);
  });
});
