import { children } from '../xml';
import type { XmlDocument, XmlElement, XmlNode } from '../xml';

/** The element that starts exactly at `start`. */
export function elementAt(doc: XmlDocument, start: number): XmlElement | undefined {
  let nodes: XmlNode[] = doc.children;
  for (;;) {
    const next = nodes.find((n): n is XmlElement => n.type === 'element' && n.start <= start && start < n.end);
    if (!next) return undefined;
    if (next.start === start) return next;
    nodes = next.children;
  }
}

/** The chain of elements from the root down to the innermost one that holds `offset`. */
export function ancestorsAt(doc: XmlDocument, offset: number): XmlElement[] {
  const chain: XmlElement[] = [];
  let nodes: XmlNode[] = doc.children;
  for (;;) {
    const next = nodes.find((n): n is XmlElement => n.type === 'element' && n.start <= offset && offset < n.end);
    if (!next) return chain;
    chain.push(next);
    nodes = next.children;
  }
}

/** Containers that only exist to hold a list, and can go when their last item goes. */
const LIST_CONTAINERS = new Set([
  'BuildingBlocks',
  'ClaimsSchema',
  'ClaimsTransformations',
  'ContentDefinitions',
  'DisplayControls',
  'ClaimsProviders',
  'TechnicalProfiles',
  'UserJourneys',
  'SubJourneys',
  'ClaimsExchanges',
  'Preconditions',
  'InputClaims',
  'OutputClaims',
  'PersistedClaims',
  'DisplayClaims',
  'InputClaimsTransformations',
  'OutputClaimsTransformations',
  'ValidationTechnicalProfiles',
]);

/** Elements a ClaimsProvider holds besides its profiles. */
const PROVIDER_LABELS = new Set(['DisplayName', 'Domain']);

/**
 * What to remove so that deleting `el` leaves no empty list behind: the element itself,
 * or the outermost container that would be left holding nothing. A container that also
 * holds a comment is kept, so the comment survives.
 */
export function removalTarget(doc: XmlDocument, el: XmlElement): XmlElement {
  const chain = ancestorsAt(doc, el.start);
  let target = el;
  for (let i = chain.length - 2; i >= 0; i--) {
    const parent = chain[i]!;
    if (chain[i + 1] !== target) break;
    const isProvider = parent.name === 'ClaimsProvider';
    if (!LIST_CONTAINERS.has(parent.name) && !isProvider) break;
    const others = parent.children.filter((c) => {
      if (c === target) return false;
      if (c.type === 'text') return doc.source.slice(c.start, c.end).trim() !== '';
      if (c.type === 'element') return !(isProvider && PROVIDER_LABELS.has(c.name));
      return true;
    });
    if (others.length) break;
    target = parent;
  }
  return target;
}

/** Steps of a journey element, in document order. */
export function stepElements(journey: XmlElement): XmlElement[] {
  return children(journey, 'OrchestrationSteps').flatMap((s) => children(s, 'OrchestrationStep'));
}
