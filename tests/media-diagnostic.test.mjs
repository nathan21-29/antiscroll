import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const routes = await readFile(new URL('../.live-media-diagnostic/routes.js', import.meta.url), 'utf8');
const source = await readFile(new URL('../.live-media-diagnostic/content.js', import.meta.url), 'utf8');

function makeObserver() {
  const observations = [];
  const listeners = {};
  const navigationListeners = {};
  let now = 0;
  let timerId = 0;
  const document = {
    body: {},
    addEventListener(type, callback) { listeners[type] = callback; },
    querySelectorAll() { return []; },
  };
  const context = vm.createContext({
    URL,
    document,
    location: { href: 'https://www.instagram.com/direct/t/sensitive-thread/' },
    window: { addEventListener() {}, navigation: {
      addEventListener(type, callback) { navigationListeners[type] = callback; },
    } },
    performance: { now: () => now },
    browser: { runtime: { sendMessage: message => {
      observations.push(message.event);
      return Promise.resolve();
    } } },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: () => ++timerId,
    clearTimeout() {},
  });
  vm.runInContext(routes, context);
  vm.runInContext(source, context);
  return {
    click(path, elapsed = 0) {
      now += elapsed;
      listeners.click({ isTrusted: true, button: 0, composedPath: () => path });
    },
    navigate(path, elapsed = 0) {
      now += elapsed;
      navigationListeners.navigate({ destination: {
        url: new URL(path, context.location.href).href, sameDocument: true,
      }, navigationType: 'push' });
    },
    observations,
  };
}

function element(localName, attributes = {}, children = []) {
  const descendants = children.flatMap(child => [child, ...child.descendants]);
  return {
    localName,
    nodeType: 1,
    descendants,
    href: attributes.href,
    getAttribute: key => attributes[key] ?? null,
    hasAttribute: key => key in attributes,
    matches: selector => {
      if (selector === 'a[href]') return localName === 'a' && 'href' in attributes;
      if (selector === "[role='article'][aria-labelledby][tabindex]") {
        return attributes.role === 'article' && 'aria-labelledby' in attributes && 'tabindex' in attributes;
      }
      if (selector === "[role='button'],button") return attributes.role === 'button' || localName === 'button';
      if (selector === 'img,video') return localName === 'img' || localName === 'video';
      return false;
    },
    querySelectorAll(selector) {
      if (selector === "a[href*='/p/'],a[href*='/reel/']") {
        return descendants.filter(node => node.matches('a[href]'));
      }
      if (selector === 'img,video') return descendants.filter(node => node.matches(selector));
      if (selector === '[data-permalink],[data-href],[data-url],[data-media-shortcode],[data-shortcode]') {
        const markers = ['data-permalink', 'data-href', 'data-url', 'data-media-shortcode', 'data-shortcode'];
        return descendants.filter(node => markers.some(marker => node.hasAttribute(marker)));
      }
      return [];
    },
    contains: node => descendants.includes(node),
  };
}

test('same-URL click outside the initiating article preserves its anonymous media session', () => {
  const observer = makeObserver();
  const anchor = element('a', { href: 'https://www.instagram.com/reel/sensitive-media/' });
  const article = element('div', { role: 'article', 'aria-labelledby': 'sensitive-label', tabindex: '-1' }, [anchor]);
  observer.click([anchor, article]);
  // A native viewer without a semantic dialog might leave the URL alone;
  // this control should remain associated with the preceding click.
  observer.click([element('div', { role: 'button', 'aria-label': 'sensitive-next-item-label' })], 50);
  observer.click([anchor, article], 50);

  assert.deepEqual(observer.observations.map(event => [event.event, event.session]), [
    ['trusted-click', 1], ['follow-up-click', 1], ['trusted-click', 2],
  ]);
  assert.equal(observer.observations[1].outsideArticle, true);
  assert.equal(observer.observations[1].sinceClickMs, 50);
  assert.doesNotMatch(JSON.stringify(observer.observations), /sensitive-/);
});

test('anchorless preview reports exact article and clicked ancestry markers without exporting their values', () => {
  const observer = makeObserver();
  const img = element('img');
  const preview = element('div', { role: 'button' }, [img]);
  const wrapper = element('div', { 'data-permalink': '/p/sensitive-media/' }, [preview]);
  const sibling = element('span', { 'data-shortcode': 'sensitive-media', 'data-private-value': 'sensitive-text' });
  const article = element('div', { role: 'article', 'aria-labelledby': 'sensitive-label', tabindex: '-1' },
    [wrapper, sibling]);
  observer.click([img, preview, wrapper, article]);
  observer.navigate('/p/sensitive-media/', 20);
  observer.navigate('/p/sensitive-different/', 50);

  const [click, navigate, unrelated] = observer.observations;
  assert.equal(click.previewMarkerRouteCount, 0);
  assert.equal(click.previewShortcodeCount, 0);
  assert.equal(click.articleMarkerRouteCount, 1);
  assert.equal(click.articleShortcodeCount, 1);
  assert.equal(click.clickedAncestryMarkerRouteCount, 1);
  assert.equal(click.clickedAncestryShortcodeCount, 0);
  assert.equal(click.articleMarkerCoverageComplete, true);
  assert.equal(click.clickedAncestryMarkerCoverageComplete, true);
  assert.equal(navigate.destination.matchesPreviewMarkers, null);
  assert.equal(navigate.destination.matchesArticleMarkers, true);
  assert.equal(navigate.destination.matchesClickedAncestryMarkers, true);
  assert.equal(unrelated.destination.matchesArticleMarkers, false);
  assert.equal(unrelated.destination.matchesClickedAncestryMarkers, false);
  assert.doesNotMatch(JSON.stringify(observer.observations), /sensitive-/);
});

test('conflicting pre-click marker kinds cannot produce a combined exact match', () => {
  const observer = makeObserver();
  const preview = element('div', { role: 'button', 'data-shortcode': 'sensitive-other' });
  const article = element('div', { role: 'article', 'aria-labelledby': 'sensitive-label', tabindex: '-1',
    'data-permalink': '/p/sensitive-media/' }, [preview]);
  observer.click([preview, article]);
  observer.navigate('/p/sensitive-media/');

  const relation = observer.observations[1].destination;
  assert.equal(relation.matchesArticleMarkerRoute, true);
  assert.equal(relation.matchesArticleShortcode, false);
  assert.equal(relation.matchesArticleMarkers, false);
  assert.equal(relation.matchesClickedAncestryMarkers, false);
  assert.doesNotMatch(JSON.stringify(observer.observations), /sensitive-/);
});

test('a truncated article marker query cannot establish an exact match', () => {
  const observer = makeObserver();
  const preview = element('div', { role: 'button' });
  const markers = Array.from({ length: 30 }, () => element('span', { 'data-permalink': '/p/sensitive-media/' }));
  markers.push(element('span', { 'data-permalink': '/p/sensitive-other/' }));
  const article = element('div', { role: 'article', 'aria-labelledby': 'sensitive-label', tabindex: '-1' },
    [preview, ...markers]);
  observer.click([preview, article]);
  observer.navigate('/p/sensitive-media/');

  const [click, navigate] = observer.observations;
  assert.equal(click.articleMarkerRouteCount, 30);
  assert.equal(click.articleMarkerCoverageComplete, false);
  assert.equal(navigate.destination.matchesArticleMarkerRoute, null);
  assert.equal(navigate.destination.matchesArticleMarkers, null);
  assert.doesNotMatch(JSON.stringify(observer.observations), /sensitive-/);
});

test('layout ancestry beyond the clicked conversation article is not media marker evidence', () => {
  const observer = makeObserver();
  const preview = element('div', { role: 'button' });
  const article = element('div', { role: 'article', 'aria-labelledby': 'sensitive-label', tabindex: '-1' }, [preview]);
  const layout = element('div', { 'data-href': '/p/sensitive-media/' }, [article]);
  observer.click([preview, article, layout]);
  observer.navigate('/p/sensitive-media/');

  const [click, navigate] = observer.observations;
  assert.equal(click.clickedAncestryMarkerRouteCount, 0);
  assert.equal(navigate.destination.matchesClickedAncestryMarkers, null);
  assert.doesNotMatch(JSON.stringify(observer.observations), /sensitive-/);
});
