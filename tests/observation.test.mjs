import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/observation.js';

const { createObservationSession } = globalThis.AntiScrollObservation;
const badge = (kind, count = null) => ({ kind, count, source: 'badge', observedAt: 10, titleCount: null });
const graphql = (kind, count = null) => ({ kind, count, source: 'graphql', sampledCount: 15, coverage: 'partial' });

test('initial empty badge and inconclusive native result stay unknown', () => {
  const session = createObservationSession('document-a', 100);
  assert.equal(session.badge(badge('unknown')).kind, 'unknown');
  assert.equal(session.graphql(graphql('unknown'), 120, 15).kind, 'unknown');
});

test('native positive arrives before hydration and partial zero cannot erase it', () => {
  const session = createObservationSession('document-a', 100);
  const first = session.graphql(graphql('positive', 1), 120, 10);
  assert.equal(first.kind, 'positive');
  assert.equal(first.documentId, 'document-a');
  assert.equal(first.sequence, 1);
  assert.equal(session.badge(badge('unknown')), null);
  assert.equal(session.graphql(graphql('unknown'), 130, 20), null);
  assert.equal(session.getCurrent(), first);
});

test('initialized DOM transitions outrank old native results', () => {
  const session = createObservationSession('document-a', 100);
  const first = session.badge(badge('positive', 1));
  const zero = session.badge(badge('zero', 0));
  assert.equal(zero.sequence, first.sequence + 1);
  assert.equal(session.graphql(graphql('positive', 1), 120, 20), null);
  assert.equal(session.getCurrent(), zero);
  assert.equal(session.badge(badge('unknown')).kind, 'unknown');
  assert.equal(session.graphql(graphql('positive', 1), 140, 30), null);
});

test('old native requests cannot change a newer document episode or positive', () => {
  const session = createObservationSession('document-b', 200);
  assert.equal(session.graphql(graphql('positive', 1), 199, 10), null);
  const first = session.graphql(graphql('positive', 2), 220, 20);
  assert.equal(session.graphql(graphql('positive', 1), 210, 25), null);
  assert.equal(session.getCurrent(), first);
});
