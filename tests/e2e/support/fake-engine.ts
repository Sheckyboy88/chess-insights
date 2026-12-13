// A stand-in for Stockfish, served in place of engine/stockfish-18-lite-single.js when a test
// asks for it. It speaks enough UCI for the page and gives every position a score made from
// the position's own text, at once. The old page and the new one therefore show the same
// result whatever the machine, and can be compared to the pixel. Tests that are about the
// engine itself run the real one.

export const FAKE_ENGINE = `'use strict';
var position = 'position startpos';
function hash(s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function score(p) {
  var moves = p.indexOf(' moves ') < 0 ? [] : p.split(' moves ')[1].split(' ');
  // One game in five is calm from start to finish, so that "No blunders found" is shown too.
  if (hash('game:' + moves.slice(0, 6).join(' ')) % 5 === 0) return 'cp ' + (15 + (hash(p) % 20));
  var h = hash(p);
  if (h % 23 === 0) return 'mate ' + (h % 2 ? 1 : -1) * (1 + (h % 7));
  return 'cp ' + ((h % 1201) - 600);
}
onmessage = function (e) {
  var line = String(e.data);
  if (line === 'uci') {
    postMessage('Stockfish 18 lite (a stand-in for tests)');
    postMessage('id name Stand-in');
    postMessage('uciok');
  } else if (line === 'isready') postMessage('readyok');
  else if (line.indexOf('position') === 0) position = line;
  else if (line.indexOf('go') === 0) {
    postMessage('info string a line with no score in it');
    postMessage('info depth 1 seldepth 1 multipv 1 score cp ' + (hash('first:' + position) % 90) + ' nodes 20 pv e2e4');
    postMessage('info depth 12 seldepth 17 multipv 1 score ' + score(position) + ' nodes 9000 nps 900000 pv e2e4 e7e5');
    postMessage('bestmove e2e4 ponder e7e5');
  }
};
`;
