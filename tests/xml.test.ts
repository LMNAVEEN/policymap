import { describe, expect, it } from 'vitest';
import { LineIndex, decodeBytes, encodeText, parseXml, serializeXml, textOf } from '../src/core/xml';
import type { XmlElement } from '../src/core/xml';

const roundTrip = (s: string) => serializeXml(parseXml(s));

describe('XML parser', () => {
  it('keeps declaration, comments, CDATA, whitespace and quote styles exactly', () => {
    const src =
      '﻿<?xml version="1.0" encoding="utf-8" ?>\r\n<!-- top -->\r\n<A x="1"  y=\'two\'>\r\n  <B/>\t<C z = "&amp;">t &lt; u<![CDATA[<raw>]]></C>\r\n  <!-- inside --></A >\r\n';
    const doc = parseXml(src);
    expect(doc.errors).toEqual([]);
    expect(serializeXml(doc)).toBe(src);
    const a = doc.root!;
    expect(a.name).toBe('A');
    expect(a.attrs.map((x) => [x.name, x.value])).toEqual([
      ['x', '1'],
      ['y', 'two'],
    ]);
    const c = a.children.find((n): n is XmlElement => n.type === 'element' && n.name === 'C')!;
    expect(c.attrs[0]!.value).toBe('&');
    expect(src.slice(c.attrs[0]!.valueStart, c.attrs[0]!.valueEnd)).toBe('&amp;');
    expect(textOf(src, c)).toBe('t < u<raw>');
  });

  it('records element spans that match the source', () => {
    const src = '<R><S a="1">x</S><T/></R>';
    const doc = parseXml(src);
    const [s, t] = doc.root!.children as XmlElement[];
    expect(src.slice(s!.start, s!.end)).toBe('<S a="1">x</S>');
    expect(src.slice(s!.start, s!.openEnd)).toBe('<S a="1">');
    expect(src.slice(s!.closeStart, s!.end)).toBe('</S>');
    expect(src.slice(t!.start, t!.end)).toBe('<T/>');
    expect(t!.selfClosing).toBe(true);
  });

  it.each([
    ['unclosed element', '<A><B></A>'],
    ['stray closing tag', '<A></X></A>'],
    ['unclosed at end of file', '<A><B>text'],
    ['broken attribute', '<A x=1><B/></A>'],
    ['lone less-than', '<A>a < b</A>'],
    ['unterminated comment', '<A><!-- never ends'],
  ])('recovers from %s, reports it and still round trips', (_, src) => {
    const doc = parseXml(src);
    expect(doc.errors.length).toBeGreaterThan(0);
    expect(serializeXml(doc)).toBe(src);
  });

  it('round trips odd but valid input', () => {
    for (const src of ['', '   ', '<A/>', '<?pi x?><A/><!-- after -->\n', '<!DOCTYPE a [<!ENTITY e "x">]><a/>']) {
      expect(roundTrip(src)).toBe(src);
    }
  });

  it('reports duplicate attributes', () => {
    expect(parseXml('<A x="1" x="2"/>').errors[0]!.message).toMatch(/Duplicate attribute x/);
  });
});

describe('line index', () => {
  it('counts LF, CRLF and CR line breaks', () => {
    const src = 'a\nb\r\nc\rd';
    const lines = new LineIndex(src);
    expect(lines.lineCount).toBe(4);
    expect(['a', 'b', 'c', 'd'].map((ch) => lines.line(src.indexOf(ch)))).toEqual([1, 2, 3, 4]);
    expect(lines.column(src.indexOf('d'))).toBe(1);
  });
});

describe('encoding', () => {
  it.each([
    ['UTF-8 with BOM', [0xef, 0xbb, 0xbf, 0x3c, 0x41, 0x2f, 0x3e]],
    ['UTF-8 without BOM', [0x3c, 0x41, 0xc3, 0xa9, 0x2f, 0x3e]],
    ['UTF-16 LE', [0xff, 0xfe, 0x3c, 0x00, 0x41, 0x00]],
    ['UTF-16 BE', [0xfe, 0xff, 0x00, 0x3c, 0x00, 0x41]],
  ])('keeps %s bytes identical', (_, bytes) => {
    const input = new Uint8Array(bytes);
    const { text, encoding } = decodeBytes(input);
    expect(encodeText(text, encoding)).toEqual(input);
  });

  it('refuses invalid UTF-8 instead of silently changing it', () => {
    expect(() => decodeBytes(new Uint8Array([0x3c, 0xff, 0x3e]))).toThrow(/not valid UTF-8/);
  });
});
