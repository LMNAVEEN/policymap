import { describe, expect, it } from 'vitest';
import { CommandError, PolicyEditor, dependentsOf, diffText } from '../src/core/edit';
import type { AddableKind } from '../src/core/edit';
import { childOrder } from '../src/core/edit/schemaOrder';
import { insertAtPath, removeElement, setAttribute, applyEdits } from '../src/core/edit/text';
import type { NodeKind } from '../src/core/policy';
import { checkSchema } from '../src/core/validate';
import { child, parseXml } from '../src/core/xml';
import { folder, tenThousandLines } from './starterPack';

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function open(name = 'SocialAndLocalAccounts', eol?: 'crlf') {
  let files = folder(name).files;
  // The starter pack is published with LF; Windows tools often save the same files with CRLF.
  if (eol === 'crlf') {
    const encoder = new TextEncoder();
    files = files.map((f) => ({ path: f.path, bytes: encoder.encode(decoder.decode(f.bytes).replace(/\r?\n/g, '\r\n')) }));
  }
  return { files, ed: new PolicyEditor(files) };
}

function keyOf(ed: PolicyEditor, kind: NodeKind, id: string): string {
  const node = [...ed.ws.graph.nodes.values()].find((n) => n.kind === kind && n.id === id);
  if (!node) throw new Error(`No ${kind} ${id}`);
  return node.key;
}

const textOf = (ed: PolicyEditor, path: string) => ed.ws.files.find((f) => f.path === path)!.doc.source;
const originalText = (files: { path: string; bytes: Uint8Array }[], path: string) => decoder.decode(files.find((f) => f.path === path)!.bytes);
const errors = (ed: PolicyEditor) => ed.allIssues().filter((i) => i.severity === 'error');

/** Lines removed and added between two texts. */
function changed(before: string, after: string) {
  const lines = diffText('f', before, after).hunks.flat();
  return { removed: lines.filter((l) => l.kind === '-').map((l) => l.text), added: lines.filter((l) => l.kind === '+').map((l) => l.text) };
}

describe('text edits keep the file as it was written', () => {
  it('reads child order from the schema', () => {
    const order = childOrder('TrustFrameworkPolicy');
    const at = (n: string) => order.indexOf(n);
    expect(at('BasePolicy')).toBeLessThan(at('BuildingBlocks'));
    expect(at('BuildingBlocks')).toBeLessThan(at('ClaimsProviders'));
    expect(at('ClaimsProviders')).toBeLessThan(at('UserJourneys'));
    expect(at('UserJourneys')).toBeLessThan(at('RelyingParty'));
    expect(childOrder('ClaimType').indexOf('DisplayName')).toBeLessThan(childOrder('ClaimType').indexOf('DataType'));
  });

  it('inserts in schema order with the file’s tabs and CRLF, above a comment that belongs to the next element', () => {
    const src = [
      '<TrustFrameworkPolicy PolicyId="X">',
      '\t<BasePolicy>',
      '\t\t<PolicyId>B</PolicyId>',
      '\t</BasePolicy>',
      '',
      '\t<!-- providers -->',
      '\t<ClaimsProviders>',
      '\t</ClaimsProviders>',
      '</TrustFrameworkPolicy>',
      '',
    ].join('\r\n');
    const doc = parseXml(src);
    const out = applyEdits(src, [insertAtPath(src, doc, doc.root!, ['BuildingBlocks', 'ClaimsSchema'], 'ClaimType', '<ClaimType Id="c" />')]);
    expect(out).toBe(
      [
        '<TrustFrameworkPolicy PolicyId="X">',
        '\t<BasePolicy>',
        '\t\t<PolicyId>B</PolicyId>',
        '\t</BasePolicy>',
        '',
        '\t<BuildingBlocks>',
        '\t\t<ClaimsSchema>',
        '\t\t\t<ClaimType Id="c" />',
        '\t\t</ClaimsSchema>',
        '\t</BuildingBlocks>',
        '\t<!-- providers -->',
        '\t<ClaimsProviders>',
        '\t</ClaimsProviders>',
        '</TrustFrameworkPolicy>',
        '',
      ].join('\r\n'),
    );

    // An empty container is opened up; a self-closing one too.
    const doc2 = parseXml(out);
    const providers = child(doc2.root!, 'ClaimsProviders')!;
    const out2 = applyEdits(out, [insertAtPath(out, doc2, providers, [], 'ClaimsProvider', '<ClaimsProvider />')]);
    expect(out2).toContain('\t<ClaimsProviders>\r\n\t\t<ClaimsProvider />\r\n\t</ClaimsProviders>');

    const src3 = '<A>\n  <InputClaims />\n</A>';
    const doc3 = parseXml(src3);
    const out3 = applyEdits(src3, [insertAtPath(src3, doc3, child(doc3.root!, 'InputClaims')!, [], 'InputClaim', '<InputClaim ClaimTypeReferenceId="x" />')]);
    expect(out3).toBe('<A>\n  <InputClaims>\n    <InputClaim ClaimTypeReferenceId="x" />\n  </InputClaims>\n</A>');
  });

  it('keeps an attribute’s quote style and escapes for it', () => {
    const src = `<A x='1' y="2"/>`;
    const el = parseXml(src).root!;
    expect(applyEdits(src, [setAttribute(src, el, 'x', `it's`)])).toBe(`<A x='it&apos;s' y="2"/>`);
    expect(applyEdits(src, [setAttribute(src, el, 'z', 'a"b')])).toBe(`<A x='1' y="2" z="a&quot;b"/>`);
  });

  it('removes an element alone on its line together with the line', () => {
    const src = '<A>\r\n  <B />\r\n  <C />\r\n</A>';
    const doc = parseXml(src);
    expect(applyEdits(src, [removeElement(src, child(doc.root!, 'B')!)])).toBe('<A>\r\n  <C />\r\n</A>');
  });
});

describe('editing the starter pack', () => {
  it('a rename without updating references breaks the dependents; the guide’s fix repairs them; undo restores exact bytes', () => {
    const { files, ed } = open();
    expect(errors(ed)).toEqual([]);
    const result = ed.run({ type: 'rename', node: keyOf(ed, 'technicalProfile', 'AAD-Common'), newId: 'AAD-Shared', updateReferences: false });

    // Only the Id line changed.
    const base = changed(originalText(files, 'TrustFrameworkBase.xml'), textOf(ed, 'TrustFrameworkBase.xml'));
    expect(base.removed).toEqual(['        <TechnicalProfile Id="AAD-Common">']);
    expect(base.added).toEqual(['        <TechnicalProfile Id="AAD-Shared">']);
    expect(result.files).toEqual(['TrustFrameworkBase.xml']);

    // Every profile that includes it is now broken, and so are the journeys that run them.
    const broken = result.added.filter((i) => i.code === 'missing-reference');
    expect(broken.length).toBeGreaterThanOrEqual(7);
    expect(result.impact.journeys).toContain(keyOf(ed, 'journey', 'SignUpOrSignIn'));
    expect(result.impact.policies.length).toBeGreaterThan(0);
    expect(result.focus).toBe(keyOf(ed, 'technicalProfile', 'AAD-Shared'));

    // The fix is proposed by code, previewed as a diff, and checked before it is offered.
    const fixes = ed.fixes(broken[0]!);
    expect(fixes[0]!.title).toBe(`Update all ${broken.length} references to AAD-Shared`);
    expect(fixes[0]!.preview.errorsAfter).toBe(0);
    expect(fixes[0]!.preview.diffs[0]!.added).toBe(broken.length);
    ed.run(fixes[0]!.command);
    expect(errors(ed)).toEqual([]);

    // Undo twice gives back the bytes that were loaded, BOM and line endings included.
    ed.undo();
    ed.undo();
    expect(ed.modified().size).toBe(0);
    for (const f of ed.exportFiles(false)) {
      expect(f.bytes, f.path).toEqual(files.find((x) => x.path === f.path)!.bytes);
    }
    ed.redo();
    ed.redo();
    expect(errors(ed)).toEqual([]);
    expect(textOf(ed, 'TrustFrameworkBase.xml')).not.toContain('"AAD-Common"');
    expect(ed.historyState()).toEqual({ undo: 'Update references to AAD-Shared', redo: undefined });
  });

  it('a rename that updates references changes one line per reference and nothing else', () => {
    const { files, ed } = open();
    const key = keyOf(ed, 'claim', 'displayName');
    const refs = ed.ws.graph.incoming.get(key)!.filter((e) => e.at).length;
    const result = ed.run({ type: 'rename', node: key, newId: 'fullName', updateReferences: true });
    expect(result.added.filter((i) => i.severity === 'error')).toEqual([]);
    let lines = 0;
    for (const path of result.files) lines += changed(originalText(files, path), textOf(ed, path)).added.length;
    // Several references can share a line; never more lines than references plus the definition.
    expect(lines).toBeGreaterThan(1);
    expect(lines).toBeLessThanOrEqual(refs + 1);
  });

  it('deleting a step closes the gap; deleting the last profile in a provider removes the provider', () => {
    const { files, ed } = open();
    const journey = keyOf(ed, 'journey', 'SignUpOrSignIn');
    ed.run({ type: 'delete', node: `step:${journey}#4` });
    const orders = [...ed.ws.graph.nodes.values()].filter((n) => n.kind === 'step' && n.parent === journey).map((n) => n.id);
    expect(orders).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(ed.allIssues().filter((i) => i.code === 'step-order')).toEqual([]);
    const diff = changed(originalText(files, 'TrustFrameworkBase.xml'), textOf(ed, 'TrustFrameworkBase.xml'));
    // Three later steps renumbered (one line each) plus the removed step's own lines.
    expect(diff.added).toHaveLength(3);
    expect(diff.added.every((l) => /OrchestrationStep Order="[456]"/.test(l))).toBe(true);

    const { ed: ed2 } = open();
    const tp = keyOf(ed2, 'technicalProfile', 'SelfAsserted-Social');
    const deps = dependentsOf(ed2.ws.graph, tp);
    expect(deps.direct.length).toBeGreaterThan(0);
    ed2.run({ type: 'delete', node: tp });
    expect(textOf(ed2, 'TrustFrameworkBase.xml')).not.toContain('<TechnicalProfile Id="SelfAsserted-Social"');
    expect(errors(ed2).every((i) => i.code === 'missing-reference' || i.code === 'claim-not-set')).toBe(true);
    expect(errors(ed2).length).toBe(deps.direct.filter((e) => e.at).length);
  });

  const kinds: AddableKind[] = ['claim', 'technicalProfile', 'claimsTransformation', 'contentDefinition', 'journey', 'subJourney'];
  const cases = kinds.flatMap((kind) => [
    { kind, eol: 'lf' as const },
    { kind, eol: 'crlf' as const },
  ]);
  it.each(cases)('adding a $kind to an extensions file with $eol line endings gives a valid policy that keeps them', async ({ kind, eol }) => {
    const { ed } = open('SocialAndLocalAccounts', eol === 'crlf' ? 'crlf' : undefined);
    const result = ed.run({ type: 'add', kind, id: `New${kind}`, policyId: 'B2C_1A_TrustFrameworkExtensions' });
    expect(result.added.filter((i) => i.severity === 'error')).toEqual([]);
    expect(keyOf(ed, kind, `New${kind}`)).toBeTruthy();
    const text = textOf(ed, 'TrustFrameworkExtensions.xml');
    // Every line break, old and new, is the file's own kind.
    if (eol === 'crlf') expect(text.replace(/\r\n/g, '').includes('\n')).toBe(false);
    else expect(text.includes('\r')).toBe(false);
    const file = ed.ws.files.find((f) => f.path === 'TrustFrameworkExtensions.xml')!;
    expect(await checkSchema([file])).toEqual([]);
  });

  it('adds a step in the middle and renumbers the steps after it', () => {
    const { ed } = open();
    const journey = keyOf(ed, 'journey', 'SignUpOrSignIn');
    ed.run({ type: 'addStep', journey, position: 2, exchangeId: 'ReadAgain', technicalProfile: 'AAD-UserReadUsingObjectId' });
    const steps = [...ed.ws.graph.nodes.values()].filter((n) => n.kind === 'step' && n.parent === journey);
    expect(steps.map((s) => s.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(ed.ws.graph.nodes.has(`claimsExchange:${journey}/readagain`)).toBe(true);
    expect(errors(ed)).toEqual([]);
  });

  it('moves a step: the two steps swap and keep the numbering', () => {
    const { ed } = open();
    const journey = keyOf(ed, 'journey', 'SignUpOrSignIn');
    const exchangesOf = (order: string) =>
      [...ed.ws.graph.nodes.values()].filter((n) => n.kind === 'claimsExchange' && n.parent === `step:${journey}#${order}`).map((n) => n.id);
    const [three, four] = [exchangesOf('3'), exchangesOf('4')];
    ed.run({ type: 'move', node: `step:${journey}#3`, direction: 1 });
    expect(exchangesOf('3')).toEqual(four);
    expect(exchangesOf('4')).toEqual(three);
    expect(ed.allIssues().filter((i) => i.code === 'step-order')).toEqual([]);
    expect(() => ed.run({ type: 'move', node: `step:${journey}#1`, direction: -1 })).toThrow(CommandError);
  });

  it('offers to renumber steps after a gap, and to correct a typo or letter case', () => {
    const { ed } = open();
    const journey = keyOf(ed, 'journey', 'SignUpOrSignIn');
    const gap = ed.run({ type: 'setAttribute', node: `step:${journey}#3`, attribute: 'Order', value: '9' });
    const issue = gap.added.find((i) => i.code === 'step-order')!;
    const [renumber] = ed.fixes(issue);
    expect(renumber!.title).toMatch(/Renumber/);
    ed.run(renumber!.command);
    expect(ed.allIssues().filter((i) => i.code === 'step-order')).toEqual([]);

    const tp = keyOf(ed, 'technicalProfile', 'AAD-UserReadUsingObjectId');
    const include = ed.ws.graph.outgoing.get(tp)!.find((e) => e.kind === 'includes')!;
    const file = ed.ws.files.find((f) => f.path === include.at!.file)!;
    const typo = ed.run({
      type: 'replaceText',
      label: 'typo',
      edits: [{ file: file.path, start: include.at!.start, end: include.at!.end, expected: 'AAD-Common', text: 'AAD-Comon' }],
    });
    const missing = typo.added.find((i) => i.code === 'missing-reference')!;
    const fixes = ed.fixes(missing);
    expect(fixes.map((f) => f.title)).toContain('Point to AAD-Common');

    const caseIssue = ed.allIssues().find((i) => i.code === 'case-mismatch' && i.at);
    if (caseIssue) {
      const [write] = ed.fixes(caseIssue);
      expect(write!.title).toMatch(/^Write it as /);
    }
  });

  it('adds and removes a claim reference, leaving the file as it was', () => {
    const { files, ed } = open();
    const tp = keyOf(ed, 'technicalProfile', 'AAD-UserReadUsingObjectId');
    ed.run({ type: 'addReference', node: tp, relation: 'outputClaim', targetId: 'email' });
    const edge = ed.ws.graph.outgoing.get(keyOf(ed, 'technicalProfile', 'AAD-UserReadUsingObjectId'))!.find((e) => e.kind === 'outputClaim' && e.targetId === 'email')!;
    expect(edge).toBeTruthy();
    const diff = changed(originalText(files, edge.at!.file), textOf(ed, edge.at!.file));
    expect(diff.removed).toEqual([]);
    expect(diff.added).toHaveLength(1);
    ed.run({ type: 'removeReference', file: edge.at!.file, start: edge.at!.start });
    expect(textOf(ed, edge.at!.file)).toBe(originalText(files, edge.at!.file));
  });

  it('refuses an edit prepared against text that has since changed', () => {
    const { ed } = open();
    expect(() =>
      ed.run({ type: 'replaceText', label: 'x', edits: [{ file: 'TrustFrameworkBase.xml', start: 0, end: 5, expected: 'nope!', text: '' }] }),
    ).toThrow(CommandError);
    expect(ed.historyState().undo).toBeUndefined();
  });

  it('validates an edit on 10,000 lines in under 100 ms', () => {
    const ed = new PolicyEditor(tenThousandLines());
    const key = [...ed.ws.graph.nodes.values()].find((n) => n.kind === 'claim' && n.id === 'email')!.key;
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const result = ed.run({ type: 'rename', node: key, newId: 'mail', updateReferences: false });
      expect(result.added.length).toBeGreaterThan(0);
      best = Math.min(best, result.ms);
      ed.undo();
    }
    console.log(`edit + checks on 10k lines: ${best.toFixed(0)} ms`);
    expect(best).toBeLessThan(100);
  });
});
