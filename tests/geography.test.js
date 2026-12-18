// Audience geography: prompt must not bias to Indonesia; explicit-country audiences
// must get a country mix containing that country. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { panelMessages } from '../lib/prompt.js';
import { validatePanel } from '../lib/panel.js';

const seg = (name) => ({
  name,
  roles: ['role a', 'role b'],
  budgets: ['$10-30', '$30-75', '$75-150'],
  buyBase: 0.3,
  objections: ['too expensive', 'does it work?'],
});

test('panel prompt no longer hardcodes an Indonesia example', () => {
  const content = panelMessages('music teachers').map((m) => m.content).join('\n');
  assert.ok(!content.includes('"ID":70'), 'example countries must be neutral');
  assert.ok(!content.includes('MY":15'), 'example countries must be neutral');
  assert.ok(!/warung|housewives/i.test(content), 'no Indonesia-specific example copy');
  assert.ok(content.includes('"US":60'), 'neutral placeholder example present');
  assert.match(content, /NEVER copy them/i);
  assert.match(content, /AUDIENCE text itself/i);
});

test('validatePanel rejects a panel that drops the country named in the audience', () => {
  const segments = Array.from({ length: 6 }, (_, i) => seg(`Musician ${i}`));
  // audience says Brazil, model copied US-only mix → invalid
  assert.equal(validatePanel({ segments, countries: { US: 100 } }, 'music teachers in Brazil'), null);
  // includes BR → valid
  const ok = validatePanel({ segments, countries: { BR: 80, US: 20 } }, 'music teachers in Brazil');
  assert.ok(ok);
  assert.ok('BR' in ok.countries);
  // audience names no country → any mix is fine
  assert.ok(validatePanel({ segments, countries: { US: 100 } }, 'music teachers, guitarists, band members'));
  // Indonesia audience still requires ID
  assert.equal(validatePanel({ segments, countries: { US: 100 } }, 'housewives in Indonesia'), null);
  assert.ok(validatePanel({ segments, countries: { ID: 85, SG: 15 } }, 'housewives in Indonesia'));
});
