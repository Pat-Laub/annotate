const test = require('node:test');
const assert = require('node:assert/strict');
const {
  rulePositions, pointInPolygon, polygonContainsPoints,
  pointsBounds, insideBounds, translatePoints, pointFromRect, scalePoints, resizeHandle, uniformScale,
  segmentDistance, simplify, paddedBounds, overlap, longAxis, reversals, progress, crossings
} = require('../_extensions/Pat-Laub/annotate/annotate-geometry.js');

test('ruled lines are evenly spaced and stay inside the requested margins', () => {
  assert.deepEqual(rulePositions(700, 52, 64), [64, 116, 168, 220, 272, 324, 376, 428, 480, 532, 584, 636]);
  assert.ok(rulePositions(700, 44, 64).length > rulePositions(700, 60, 64).length);
});

const loop = [[0, 0], [10, 0], [10, 10], [0, 10]];

test('lasso containment requires every point of a stroke to be enclosed', () => {
  assert.equal(pointInPolygon([5, 5], loop), true);
  assert.equal(pointInPolygon([15, 5], loop), false);
  assert.equal(polygonContainsPoints(loop, [[2, 2], [8, 8]]), true);
  assert.equal(polygonContainsPoints(loop, [[2, 2], [12, 8]]), false);
});

test('selection bounds support padded hit testing', () => {
  const box = pointsBounds([[2, 8], [7, 3], [4, 12]]);
  assert.deepEqual(box, [2, 3, 7, 12]);
  assert.equal(insideBounds([8, 4], box, 1), true);
  assert.equal(insideBounds([9, 4], box, 1), false);
});

test('translating points retains their pressure samples', () => {
  assert.deepEqual(translatePoints([[1, 2, 0.4], [3, 5, 0.8]], 10, -2), [
    [11, 0, 0.4], [13, 3, 0.8]
  ]);
});

test('viewport points map through the slide rectangle without losing overscan', () => {
  const rect = { left: 100, top: 50, width: 1244, height: 700 };
  assert.deepEqual(pointFromRect([722, 400], rect, 1244, 700), [622, 350]);
  assert.deepEqual(pointFromRect([50, 775], rect, 1244, 700), [-50, 725]);
});

test('selection resizing scales coordinates around a fixed corner and retains pressure', () => {
  assert.deepEqual(scalePoints([[10, 20, 0.4], [30, 40, 0.8]], [10, 20], 2), [
    [10, 20, 0.4], [50, 60, 0.8]
  ]);
  assert.equal(uniformScale([0, 0], [10, 10], [20, 20], 0.1), 2);
  assert.equal(uniformScale([0, 0], [10, 10], [-5, -5], 0.1), 0.1);
});

test('resize handles identify the nearest selection corner', () => {
  var box = [10, 20, 100, 80];
  assert.deepEqual(resizeHandle([13, 23], box, 8), { name: 'nw', point: [10, 20] });
  assert.deepEqual(resizeHandle([96, 77], box, 8), { name: 'se', point: [100, 80] });
  assert.equal(resizeHandle([55, 50], box, 8), null);
});

test('erasing is measured to the segment, not only to its samples', () => {
  assert.equal(segmentDistance(5, 3, [0, 0], [10, 0]), 3);
  assert.equal(segmentDistance(13, 4, [0, 0], [10, 0]), 5);
  assert.equal(segmentDistance(3, 4, [0, 0], [0, 0]), 5);
});

test('simplifying keeps the corners and drops what lies between them', () => {
  assert.deepEqual(simplify([[0, 0], [5, 0.5], [10, 0], [10, 5], [10, 10]], 2), [[0, 0], [10, 0], [10, 10]]);
});

// The measures that tell a scribble from handwriting; scribbleTargets() in
// annotate.js holds the thresholds they are judged against.
const scribble = [[0, 0], [100, 4], [0, 8], [100, 12], [2, 14]];
const wave = [[0, 0], [25, 20], [50, 0], [75, 20], [100, 0]];

test('a scribble doubles back along its long axis and gets nowhere; a wave does neither', () => {
  assert.equal(reversals(scribble, 10), 3);
  assert.equal(reversals(wave, 10), 0);
  assert.ok(progress(scribble) < 0.05);
  assert.ok(progress(wave) > 0.5);
});

test('a line has a long axis along itself', () => {
  const [x, y, elongation] = longAxis([[0, 0], [50, 1], [100, 0]]);
  assert.ok(Math.abs(x) > 0.99 && Math.abs(y) < 0.01);
  assert.ok(elongation > 5);
});

test('crossings stop being counted at the limit', () => {
  const upright = [[50, -10], [50, 30]];
  assert.equal(crossings(scribble, upright, 10), 4);
  assert.equal(crossings(scribble, upright, 3), 3);
});

test('a straight stroke has an area to overlap once padded, and an empty one has none', () => {
  const box = paddedBounds([[0, 5], [10, 5]], 4);
  assert.deepEqual(box, [-4, 1, 14, 9]);
  assert.equal(overlap(box, [-4, 1, 5, 9]), 1);
  assert.equal(overlap(box, paddedBounds([[100, 100], [110, 110]], 4)), 0);
  assert.equal(overlap(box, paddedBounds([], 4)), 0);
});
