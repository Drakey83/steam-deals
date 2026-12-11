// Putting tags in and taking them out of "Your taste" by hand (logic/taste.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { rankDeals } from "../src/renderer/logic/ranking.js";
import { addTasteTag, buildTasteModel, clearTaste, MAX_TASTE_EDITS, normalizeTasteEdits, removeTasteTag, restoreTasteTag, useLibraryAgain } from "../src/renderer/logic/taste.js";

const ROGUELIKE = 1;
const ACTION = 2;
const SINGLEPLAYER = 3;
const PUZZLE = 4;
const tags = (pairs) => pairs.map(([id, w]) => ({ id, w }));
const game = (appid, tagPairs) => ({ appid, name: `Game ${appid}`, discount: 75, rating: 90, reviews: 1000, priceCents: 500, tagids: tagPairs.map(([id]) => id), tags: tags(tagPairs) });
const settings = { catalog: "sale", minDiscount: 50, minRating: 80, minReviews: 0, hideOwned: true, selectedTags: [], weights: { discount: 40, rating: 35, popularity: 25 }, sort: "match", personalWeight: 100 };
const lib = { owned: new Set(), wishlist: new Set(), signedIn: true };

const roguelike = game(10, [[ROGUELIKE, 0.5], [ACTION, 0.3], [SINGLEPLAYER, 0.2]]);
const puzzle = game(20, [[PUZZLE, 0.6], [SINGLEPLAYER, 0.4]]);
const action = game(21, [[ACTION, 0.6], [SINGLEPLAYER, 0.4]]);
const filler = Array.from({ length: 20 }, (_, i) => game(100 + i, [[SINGLEPLAYER, 0.5], [PUZZLE, 0.25], [ACTION, 0.25]]));
const deals = [roguelike, puzzle, action, ...filler];
const taste = { affinity: { [ROGUELIKE]: 0.4, [ACTION]: 0.4, [SINGLEPLAYER]: 0.2 }, anchors: [] };
const order = (edits) => rankDeals({ deals, settings, library: lib, personal: true, model: buildTasteModel(taste, deals, [], edits) }).list.map((d) => d.appid);

test("no edits: the model is exactly the library's", () => {
  const plain = buildTasteModel(taste, deals);
  const empty = buildTasteModel(taste, deals, [], { added: [], removed: [] });
  assert.deepEqual(empty.topTags, plain.topTags);
  assert.deepEqual(empty.learnedTags, plain.topTags);
  assert.deepEqual(order({}), rankDeals({ deals, settings, library: lib, personal: true, model: plain }).list.map((d) => d.appid));
});

test("adding a tag puts it in Your taste and pushes its games up", () => {
  const before = order({});
  assert.ok(before.indexOf(20) > before.indexOf(21), "the puzzle game starts below the action game");
  const model = buildTasteModel(taste, deals, [], { added: [PUZZLE] });
  assert.equal(model.topTags[0], PUZZLE, "added tags come first");
  assert.ok(model.added.has(PUZZLE));
  assert.ok(!model.learnedTags.includes(PUZZLE), "it wasn't learned");
  const after = order({ added: [PUZZLE] });
  assert.ok(after.indexOf(20) < after.indexOf(21), "now the puzzle game ranks above the action game");
});

test("removing a learned tag takes it out of Your taste and stops it pushing games up, without penalising them", () => {
  const model = buildTasteModel(taste, deals, [], { removed: [ROGUELIKE] });
  assert.ok(!model.topTags.includes(ROGUELIKE));
  assert.ok(model.learnedTags.includes(ROGUELIKE), "still known as learned, so it can be restored");
  assert.equal(model.lift.get(ROGUELIKE), 0, "neutral, not disliked");
  // The roguelike game is also an action game, so it can stay first; its lead over the plain action game shrinks.
  const plain = buildTasteModel(taste, deals);
  const gap = (m) => m.raw(roguelike) - m.raw(action);
  assert.ok(gap(model) < gap(plain), "the roguelike game loses the boost its roguelike tag gave it");});

test("edit helpers: add, remove (learned or not), restore, and odd input", () => {
  const E = (added, removed) => ({ added, removed, cleared: false });
  let e = addTasteTag(null, PUZZLE);
  assert.deepEqual(e, E([PUZZLE], []));
  assert.deepEqual(addTasteTag(e, PUZZLE), e, "adding twice changes nothing");
  assert.deepEqual(removeTasteTag(e, PUZZLE, false), E([], []), "an added tag just goes away");
  e = removeTasteTag(e, ROGUELIKE, true);
  assert.deepEqual(e, E([PUZZLE], [ROGUELIKE]), "a learned tag is remembered as removed");
  assert.deepEqual(addTasteTag(e, ROGUELIKE), E([PUZZLE, ROGUELIKE], []), "adding it back clears the removal");
  assert.deepEqual(restoreTasteTag(e, ROGUELIKE), E([PUZZLE], []));
  assert.deepEqual(normalizeTasteEdits({ added: [1, "2", -3, "x", 1], removed: "nope" }), E([1, 2], []));
  const many = Array.from({ length: MAX_TASTE_EDITS + 5 }, (_, i) => i + 1).reduce((acc, id) => addTasteTag(acc, id), null);
  assert.equal(many.added.length, MAX_TASTE_EDITS, "capped");
});

test("removing tags one at a time empties Your taste, and they stay removed after a rebuild", () => {
  // 15 tags the library likes, strongest first; the panel shows 12.
  const affinity = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [100 + i, 15 - i]));
  const deals = Array.from({ length: 15 }, (_, i) => ({ appid: i + 1, tags: [{ id: 100 + i, w: 1 }] }));
  let edits = { added: [], removed: [] };
  const model = (aff = affinity) => buildTasteModel({ affinity: aff }, deals, [], edits);
  assert.equal(model().topTags.length, 12);
  edits = removeTasteTag(edits, 100, model().learnedAll.has(100));
  assert.equal(model().topTags.length, 11, "one fewer: nothing slides into its place");
  assert.ok(!model().topTags.includes(112));
  while (model().topTags.length) {
    const id = model().topTags[0];
    edits = removeTasteTag(edits, id, model().learnedAll.has(id));
  }
  assert.deepEqual(model().topTags, [], "all gone, one by one");
  assert.ok(deals.slice(0, 12).every((d) => model().raw(d) <= 0), "the removed tags lift no game");
  assert.ok(model().raw(deals[12]) > 0, "the rest of what the library taught still counts");
  // A rebuild where playtime moved things around: the removed tags stay out.
  const rebuilt = Object.fromEntries(Object.entries(affinity).map(([id, a]) => [id, a + (Number(id) % 3)]));
  assert.ok(model(rebuilt).topTags.every((id) => !edits.removed.includes(id)));
});

test("Remove all: nothing learned is left, only tags added afterwards; Use my library again brings it back", () => {
  const affinity = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [100 + i, 15 - i]));
  const deals = Array.from({ length: 15 }, (_, i) => ({ appid: i + 1, tags: [{ id: 100 + i, w: 1 }] }));
  let edits = clearTaste();
  let m = buildTasteModel({ affinity }, deals, [], edits);
  assert.deepEqual(m.topTags, [], "empty, not refilled from the library");
  assert.ok(deals.every((d) => m.raw(d) <= 0), "no learned tag lifts any game");
  assert.deepEqual(m.similar(deals[0]), [], "no 'because you played' from the library");
  edits = addTasteTag(edits, 105);
  m = buildTasteModel({ affinity }, deals, [], edits);
  assert.deepEqual(m.topTags, [105], "only what was added afterwards");
  assert.equal(edits.cleared, true, "adding a tag keeps the library switched off");
  edits = removeTasteTag(edits, 105, true);
  assert.equal(edits.cleared, true, "and so does removing one");
  edits = useLibraryAgain(edits);
  m = buildTasteModel({ affinity }, deals, [], edits);
  assert.equal(m.topTags.length, 11, "the library counts again, minus the tag removed meanwhile");
});

test("removals are kept deep enough that removing tag after tag sticks", () => {
  let edits = { added: [], removed: [] };
  for (let i = 0; i < 150; i++) edits = removeTasteTag(edits, 1000 + i, true);
  assert.equal(normalizeTasteEdits(edits).removed.length, 150, "150 removals all remembered (it used to stop at 60)");
});

test("a tag the person adds weighs as much as their strongest learned tag", () => {
  const affinity = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [100 + i, 15 - i]));
  const deals = Array.from({ length: 16 }, (_, i) => ({ appid: i + 1, tags: [{ id: 100 + i, w: 1 }] }));
  const plain = buildTasteModel({ affinity }, deals, [], {});
  const withAdded = buildTasteModel({ affinity }, deals, [], addTasteTag(null, 115)); // a tag the library never saw
  assert.ok(withAdded.raw(deals[15]) >= Math.max(...deals.slice(0, 15).map((d) => plain.raw(d))), "at least the top learned lift");
  assert.ok(withAdded.raw(deals[15]) > 0);
});
