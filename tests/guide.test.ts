import { describe, expect, it } from 'vitest';
import { PolicyEditor } from '../src/core/edit';
import { GuideError, answerToCommand, parseAnswer } from '../src/core/guide/answer';
import { complete, isLocal } from '../src/core/guide/providers';
import { Redactor, describeSummary } from '../src/core/guide/redact';
import { buildRequest } from '../src/core/guide/request';
import type { GuideSource } from '../src/core/guide/request';
import type { Issue } from '../src/core/validate';
import { folder, starterFolders } from './starterPack';

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function sourceOf(ed: PolicyEditor): GuideSource {
  return { files: new Map(ed.ws.files.map((f) => [f.path, { text: f.doc.source }])), nodes: ed.ws.graph.nodes };
}

const why = () => 'B2C looks up every reference by Id.';

/** LocalAccounts with one reference misspelled, as if typed by hand. */
function withTypo() {
  const ed = new PolicyEditor(folder('LocalAccounts').files);
  const tp = [...ed.ws.graph.nodes.values()].find((n) => n.id === 'AAD-UserReadUsingObjectId')!;
  const include = ed.ws.graph.outgoing.get(tp.key)!.find((e) => e.kind === 'includes')!;
  const result = ed.run({
    type: 'replaceText',
    label: 'typo',
    edits: [{ file: include.at!.file, start: include.at!.start, end: include.at!.end, expected: 'AAD-Common', text: 'AAD-Comon' }],
  });
  const issue = result.added.find((i) => i.code === 'missing-reference')!;
  return { ed, issue };
}

describe('redaction', () => {
  it('hides every web address, tenant name, GUID and email in the starter pack, and restores the exact text', () => {
    for (const f of starterFolders()) {
      for (const file of f.files) {
        const text = decoder.decode(file.bytes);
        const r = new Redactor();
        const hidden = r.redact(text);
        const where = `${f.name}/${file.path}`;
        expect(hidden, where).not.toMatch(/https?:\/\//i);
        expect(hidden, where).not.toMatch(/yourtenant|onmicrosoft\.com|b2clogin\.com/i);
        expect(hidden, where).not.toMatch(GUID);
        expect(hidden, where).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
        expect(r.restore(hidden), where).toBe(text);
      }
    }
  });

  it('hides secrets in metadata and key containers, but keeps policy Ids readable', () => {
    const text = [
      '<TrustFrameworkPolicy TenantId="contoso.onmicrosoft.com" PolicyId="B2C_1A_signup">',
      '<Item Key="client_id">00000000-1111-2222-3333-444444444444</Item>',
      '<Item Key="client_secret">s3cr3tV4lu3</Item>',
      '<Item Key="ApiVersion">1.0</Item>',
      '<Item Key="ServiceUrl">https://api.contoso.com/check?code=abc</Item>',
      '<Key Id="client_secret" StorageReferenceId="B2C_1A_FacebookSecret" />',
      '<TechnicalProfile Id="AAD-UserReadUsingObjectId-CheckRefreshTokenDate">',
      'token=Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3BxcnN0',
    ].join('\n');
    const r = new Redactor();
    const hidden = r.redact(text);
    expect(hidden).not.toMatch(/contoso|s3cr3t|FacebookSecret|00000000-|Zm9vYmFy/);
    expect(hidden).toContain('TenantId="TENANT_1"');
    expect(hidden).toContain('<Item Key="client_id">SECRET_1</Item>');
    expect(hidden).toContain('<Item Key="client_secret">SECRET_2</Item>');
    expect(hidden).toContain('<Item Key="ApiVersion">1.0</Item>');
    expect(hidden).toContain('AAD-UserReadUsingObjectId-CheckRefreshTokenDate');
    expect(hidden).toContain('PolicyId="B2C_1A_signup"');
    expect(r.restore(hidden)).toBe(text);
    expect(describeSummary(r.summary())).toMatch(/^Hidden: /);
  });

  it('gives one value one placeholder, and never reuses a word already in the text', () => {
    const r = new Redactor();
    const hidden = r.redact('URL_1 http://a.example/x and http://a.example/x and http://b.example');
    expect(hidden).toBe('URL_1 URL_2 and URL_2 and URL_3');
    expect(r.restore(hidden)).toBe('URL_1 http://a.example/x and http://a.example/x and http://b.example');
    expect(r.unknownPlaceholders('URL_9 and URL_2')).toEqual(['URL_9']);
  });
});

describe('the request sent to a model', () => {
  it('holds the problem, the XML around it and the Ids it could mean, with private values hidden', () => {
    const { ed, issue } = withTypo();
    const req = buildRequest(sourceOf(ed), [issue], { why, edit: 'typo', offered: ['Point to AAD-Common'] });
    expect(req.user).toContain('Technical profile "AAD-Comon" is not defined');
    expect(req.user).toContain('<IncludeTechnicalProfile ReferenceId="AAD-Comon" />');
    expect(req.user).toMatch(/Existing technicalProfile Ids spelled most like "AAD-Comon": AAD-Common/);
    expect(req.user).toContain('Fixes the checker already offers: Point to AAD-Common');
    expect(req.user).not.toMatch(/yourtenant|https?:\/\//);
    expect(req.user).not.toMatch(GUID);
    expect(req.excerpts).toHaveLength(1);
    expect(req.excerpts[0]!.endLine - req.excerpts[0]!.startLine).toBeLessThan(80);
  });
});

describe('the model’s answer', () => {
  it('is read from plain JSON, fenced JSON, or JSON with words around it', () => {
    const json = '{"explanation":"x","fix":null}';
    expect(parseAnswer(json)).toEqual({ explanation: 'x', fix: null });
    expect(parseAnswer('```json\n' + json + '\n```')).toEqual({ explanation: 'x', fix: null });
    expect(parseAnswer('Sure! ' + json + ' Hope that helps.')).toEqual({ explanation: 'x', fix: null });
    expect(() => parseAnswer('I think you should rename it.')).toThrow(GuideError);
  });

  it('becomes an edit that the editor re-validates before anything is applied', () => {
    const { ed, issue } = withTypo();
    const src = sourceOf(ed);
    const req = buildRequest(src, [issue], { why });
    const answer = parseAnswer(
      JSON.stringify({
        explanation: 'The include names a profile that does not exist; it is a typo for AAD-Common.',
        // Indentation is wrong on purpose: small models often get it wrong.
        fix: { summary: 'Fix the typo', edits: [{ file: 'TrustFrameworkBase.xml', find: '<IncludeTechnicalProfile   ReferenceId="AAD-Comon" />', replace: '<IncludeTechnicalProfile ReferenceId="AAD-Common" />' }] },
      }),
    );
    const command = answerToCommand(answer, req, src.files);
    const preview = ed.preview(command);
    expect(preview.errorsBefore).toBe(1);
    expect(preview.errorsAfter).toBe(0);
    expect(preview.diffs[0]!.added).toBe(1);
    expect(preview.diffs[0]!.removed).toBe(1);
  });

  it('puts hidden values back and keeps the file’s line endings', () => {
    const src: GuideSource = {
      files: new Map([['P.xml', { text: '<A>\r\n  <B Url="https://contoso.b2clogin.com/x" />\r\n</A>\r\n' }]]),
      nodes: new Map(),
    };
    const issue: Issue = { code: 'schema', severity: 'error', message: 'B is wrong', nodes: [], at: { file: 'P.xml', start: 7, end: 47, startLine: 2, endLine: 2 } };
    const req = buildRequest(src, [issue], { why });
    expect(req.user).toContain('<B Url="URL_1" />');
    const command = answerToCommand(
      { explanation: '', fix: { summary: 's', edits: [{ file: 'P.xml', find: '<B Url="URL_1" />\n</A>', replace: '<C Url="URL_1" />\n</A>' }] } },
      req,
      src.files,
    );
    expect(command.type === 'replaceText' && command.edits[0]!.text).toBe('<C Url="https://contoso.b2clogin.com/x" />\r\n</A>');
  });

  it('is refused when it does not match the excerpt, is ambiguous, or invents a hidden value', () => {
    const { ed, issue } = withTypo();
    const src = sourceOf(ed);
    const req = buildRequest(src, [issue], { why });
    const fix = (find: string, replace = 'x') => ({ explanation: '', fix: { summary: 's', edits: [{ file: 'TrustFrameworkBase.xml', find, replace }] } });
    expect(() => answerToCommand(fix('<NotThere />'), req, src.files)).toThrow(/not in the excerpt/);
    expect(() => answerToCommand(fix('>'), req, src.files)).toThrow(/ambiguous/);
    expect(() => answerToCommand(fix('ReferenceId="AAD-Comon"', 'ReferenceId="URL_7"'), req, src.files)).toThrow(/stands for nothing/);
    expect(() => answerToCommand({ explanation: '', fix: null }, req, src.files)).toThrow(GuideError);
  });
});

describe('providers', () => {
  it('knows which addresses stay on this computer', () => {
    expect(isLocal('http://localhost:11434')).toBe(true);
    expect(isLocal('http://127.0.0.1:1234/')).toBe(true);
    expect(isLocal('https://api.example.com')).toBe(false);
    expect(isLocal('not a url')).toBe(false);
  });
});

/**
 * Runs only with OLLAMA_MODEL set (for example llama3.2), against a local Ollama:
 * the real round trip from problem to re-validated fix.
 */
describe.runIf(!!process.env.OLLAMA_MODEL)('a real local model', () => {
  it('explains a typo and its fix is checked by the editor', { timeout: 180_000 }, async () => {
    const { ed, issue } = withTypo();
    const src = sourceOf(ed);
    const req = buildRequest(src, [issue], { why });
    const raw = await complete({ enabled: true, kind: 'ollama', baseUrl: 'http://localhost:11434', model: process.env.OLLAMA_MODEL! }, [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ]);
    const answer = parseAnswer(raw);
    console.log('explanation:', answer.explanation);
    console.log('fix:', JSON.stringify(answer.fix));
    expect(answer.explanation.length).toBeGreaterThan(20);
    if (answer.fix) {
      try {
        const preview = ed.preview(answerToCommand(answer, req, src.files));
        console.log(`re-validated: errors ${preview.errorsBefore} -> ${preview.errorsAfter}`);
      } catch (e) {
        console.log('fix refused:', (e as Error).message);
      }
    }
  });
});
