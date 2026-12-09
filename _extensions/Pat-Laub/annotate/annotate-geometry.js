// Pure geometry shared by the annotation UI and its tests. Keeping these
// operations free of DOM and reveal.js state also makes them portable to a
// presenter/viewer setup.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AnnotationGeometry = api;
})(typeof window !== 'undefined' ? window : this, function () {
  function rulePositions(height, spacing, margin) {
    var out = [];
    for (var y = margin; y <= height - margin; y += spacing) out.push(y);
    return out;
  }

  function pointInPolygon(point, polygon) {
    var inside = false, x = point[0], y = point[1];
    for (var i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      var a = polygon[i], b = polygon[j];
      var crosses = (a[1] > y) !== (b[1] > y) &&
        x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0];
      if (crosses) inside = !inside;
    }
    return inside;
  }

  function polygonContainsPoints(polygon, points) {
    return polygon.length >= 3 && points.length > 0 && points.every(function (p) {
      return pointInPolygon(p, polygon);
    });
  }

  function pointsBounds(points) {
    if (!points.length) return null;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    points.forEach(function (p) {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    });
    return [x0, y0, x1, y1];
  }

  function insideBounds(point, box, padding) {
    padding = padding || 0;
    return !!box && point[0] >= box[0] - padding && point[0] <= box[2] + padding &&
      point[1] >= box[1] - padding && point[1] <= box[3] + padding;
  }

  function translatePoints(points, dx, dy) {
    return points.map(function (p) { return [p[0] + dx, p[1] + dy, p[2]]; });
  }

  // Convert a browser viewport point through the rendered slide rectangle.
  // Points outside the rectangle deliberately remain outside the canvas; the
  // annotation surface extends into Reveal's letterbox so strokes can begin at
  // an edge without being clipped.
  function pointFromRect(point, rect, width, height) {
    return [
      Math.round((point[0] - rect.left) / rect.width * width * 10) / 10,
      Math.round((point[1] - rect.top) / rect.height * height * 10) / 10
    ];
  }

  function scalePoints(points, anchor, scale) {
    return points.map(function (p) {
      return [
        anchor[0] + (p[0] - anchor[0]) * scale,
        anchor[1] + (p[1] - anchor[1]) * scale,
        p[2]
      ];
    });
  }

  function resizeHandle(point, box, radius) {
    if (!box) return null;
    var corners = [
      ['nw', box[0], box[1]], ['ne', box[2], box[1]],
      ['se', box[2], box[3]], ['sw', box[0], box[3]]
    ];
    var best = null, distance = Infinity;
    corners.forEach(function (corner) {
      var d = Math.hypot(point[0] - corner[1], point[1] - corner[2]);
      if (d <= radius && d < distance) {
        best = { name: corner[0], point: [corner[1], corner[2]] };
        distance = d;
      }
    });
    return best;
  }

  // Project the dragged corner onto its original diagonal from the fixed
  // opposite corner. This gives one uniform scale even if the pointer wanders
  // sideways, preserving handwriting proportions rather than skewing it.
  function uniformScale(anchor, originalCorner, draggedCorner, minimum) {
    var x = originalCorner[0] - anchor[0], y = originalCorner[1] - anchor[1];
    var length = x * x + y * y;
    if (!length) return 1;
    var scale = ((draggedCorner[0] - anchor[0]) * x +
      (draggedCorner[1] - anchor[1]) * y) / length;
    return Math.max(minimum || 0, scale);
  }

  // Distance from (x, y) to the segment a–b: erasing tests segments, not just
  // points, so a fast (and therefore sparsely sampled) stroke is still hit.
  function segmentDistance(x, y, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    var t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
  }

  // Ramer-Douglas-Peucker: drop the points that are not doing anything, so the
  // scribble tests compare tens of segments rather than hundreds.
  function simplify(p, tol) {
    if (p.length < 3) return p;
    var a = p[0], b = p[p.length - 1], far = 0, max = -1;
    for (var i = 1; i < p.length - 1; i++) {
      var d = segmentDistance(p[i][0], p[i][1], a, b);
      if (d > max) { max = d; far = i; }
    }
    if (max <= tol) return [a, b];
    return simplify(p.slice(0, far + 1), tol).slice(0, -1).concat(simplify(p.slice(far), tol));
  }

  /* -------------------------- telling a scribble ------------------------- */

  function paddedBounds(points, padding) {
    var box = pointsBounds(points);
    return box && [box[0] - padding, box[1] - padding, box[2] + padding, box[3] + padding];
  }

  // Intersection area as a fraction of the smaller box: a cheap filter that
  // costs nothing, ahead of the crossing count that actually decides.
  function overlap(a, b) {
    if (!a || !b) return 0;
    var w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    var h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (w <= 0 || h <= 0) return 0;
    return w * h / Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  }

  // The direction of greatest variance: the first principal component, which
  // for a 2x2 covariance matrix is one line of algebra rather than anything
  // iterative. Third is the spread along it against the spread across it.
  function longAxis(p) {
    var mx = 0, my = 0, xx = 0, xy = 0, yy = 0, i;
    for (i = 0; i < p.length; i++) { mx += p[i][0]; my += p[i][1]; }
    mx /= p.length; my /= p.length;
    for (i = 0; i < p.length; i++) {
      var dx = p[i][0] - mx, dy = p[i][1] - my;
      xx += dx * dx; xy += dx * dy; yy += dy * dy;
    }
    var a = 0.5 * Math.atan2(2 * xy, xx - yy);
    var mid = (xx + yy) / 2, off = Math.hypot((xx - yy) / 2, xy);
    return [Math.cos(a), Math.sin(a), Math.sqrt((mid + off) / Math.max(mid - off, 1e-9))];
  }

  // How many times a stroke doubles back along its own long axis. Measuring
  // along that axis is what separates a scribble, which sweeps back over
  // itself, from a wave, which keeps going however much it wiggles across it.
  // `travel` is hysteresis: the stroke has to come back a real distance rather
  // than jitter over a turning point.
  function reversals(p, travel) {
    var u = longAxis(p), n = 0, dir = 0, turn = null;
    for (var i = 0; i < p.length; i++) {
      var at = p[i][0] * u[0] + p[i][1] * u[1];
      if (turn === null) { turn = at; continue; }
      var d = at - turn;
      if (!dir) {
        if (Math.abs(d) >= travel) { dir = d > 0 ? 1 : -1; turn = at; }
      } else if (d * dir > 0) {
        turn = at;  // still going the same way; carry the turning point along
      } else if (Math.abs(d) >= travel) {
        n++; dir = -dir; turn = at;
      }
    }
    return n;
  }

  // How far a stroke got, against how far it went to get there. A scribble
  // sweeps back and forth over one spot and so scores near zero; a letter,
  // however much it doubles back on its way, still ends up somewhere.
  function progress(p) {
    var path = 0;
    for (var i = 1; i < p.length; i++) {
      path += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    }
    if (!path) return 1;
    return Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]) / path;
  }

  // Segment-segment crossings between two polylines, up to `limit` — the caller
  // only asks whether there are at least that many, so stop counting there.
  function crossings(a, b, limit) {
    var n = 0;
    for (var i = 1; i < a.length; i++) {
      for (var j = 1; j < b.length; j++) {
        if (crosses(a[i - 1], a[i], b[j - 1], b[j]) && ++n >= limit) return n;
      }
    }
    return n;
  }

  function crosses(a, b, c, d) {
    function side(p, q, r) {
      return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    }
    // Each segment must have the other's endpoints on opposite sides of it.
    return (side(c, d, a) > 0) !== (side(c, d, b) > 0) &&
      (side(a, b, c) > 0) !== (side(a, b, d) > 0);
  }

  return {
    rulePositions: rulePositions,
    pointInPolygon: pointInPolygon,
    polygonContainsPoints: polygonContainsPoints,
    pointsBounds: pointsBounds,
    insideBounds: insideBounds,
    translatePoints: translatePoints,
    pointFromRect: pointFromRect,
    scalePoints: scalePoints,
    resizeHandle: resizeHandle,
    uniformScale: uniformScale,
    segmentDistance: segmentDistance,
    simplify: simplify,
    paddedBounds: paddedBounds,
    overlap: overlap,
    longAxis: longAxis,
    reversals: reversals,
    progress: progress,
    crossings: crossings
  };
});
