'use strict';

/* Обложки игр: [фон, содержимое SVG 64×64] */
const COVERS = (() => {
  const ink = '#1d2530', cream = '#f1e7d3', white = '#fbf8f1', red = '#d9503f', yellow = '#eeb437', green = '#3f8f63',
    blue = '#3a72b8', sky = '#a5cfe3', violet = '#5c4d99', grey = '#7d8896', brown = '#8a5a3b', night = '#2f4062';
  const rect = (x, y, w, h, fill, r) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r || 0}" fill="${fill}"/>`;
  const dot = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
  const line = (d, color, width) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const shape = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
  const text = (x, y, size, fill, value) => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="700" text-anchor="middle">${value}</text>`;
  const cells = (list, size, step) => list.map(([x, y, fill]) => rect(x * step, y * step, size, size, fill, 1)).join('');
  const turned = (angle, inner) => `<g transform="rotate(${angle} 32 32)">${inner}</g>`;
  const card = (x, y, value, color) => rect(x, y, 24, 34, white, 3) + text(x + 12, y + 24, 20, color, value);
  const board = (dark, light) => rect(0, 0, 64, 64, light) +
    [0, 1, 2, 3].flatMap(y => [0, 1, 2, 3].filter(x => (x + y) % 2).map(x => rect(x * 16, y * 16, 16, 16, dark))).join('');
  const ring = n => [0, 1, 2, 3, 4, 5].map(i => i * Math.PI / 3 - Math.PI / 2)
    .map((a, i) => dot((32 + Math.cos(a) * 13).toFixed(1), (32 + Math.sin(a) * 13).toFixed(1), 5, i === n ? red : ink)).join('');

  return {
    g2048: [cream, [['2', 9, 9, white, ink], ['0', 33, 9, yellow, white], ['4', 9, 33, red, white], ['8', 33, 33, ink, white]]
      .map(([n, x, y, fill, color]) => rect(x, y, 22, 22, fill, 3) + text(x + 11, y + 16.5, 16, color, n)).join('')],
    tetris: [night, cells([[2, 1, yellow], [3, 1, yellow], [4, 1, yellow], [3, 2, yellow], [0, 7, blue], [0, 6, blue], [0, 5, blue], [1, 7, blue],
      [2, 7, red], [2, 6, red], [1, 6, red], [1, 5, red], [4, 7, green], [5, 7, green], [5, 6, green], [6, 6, green], [7, 7, sky], [7, 6, sky], [7, 5, sky], [7, 4, sky]], 7.2, 8)],
    snake: [green, line('M10 48H30V32H16V16H40', cream, 8) + dot(40, 14.6, 1.4, ink) + dot(53, 32, 5, red)],
    flappy: [sky, rect(42, 0, 12, 18, green) + rect(39, 14, 18, 6, green) + rect(42, 46, 12, 18, green) + rect(39, 44, 18, 6, green) +
      dot(21, 32, 10, yellow) + dot(25, 29, 3.4, white) + dot(26, 29, 1.5, ink) + shape('M29 33H38L30 38Z', red) + shape('M9 31H20L13 37Z', white)],
    wordle: [night, [[green, grey, yellow], [green, yellow, grey], [green, green, green]]
      .flatMap((row, y) => row.map((fill, x) => rect(9 + x * 16, 9 + y * 16, 14, 14, fill, 2))).join('')],
    hangman: [cream, line('M12 54H36M20 54V10H42V20', ink, 3.5) + `<circle cx="42" cy="26" r="6" fill="none" stroke="${red}" stroke-width="3.5"/>` + line('M44 54H50M56 54H57', ink, 3.5)],
    minesweeper: [grey, [0, 1, 2].flatMap(y => [0, 1, 2].map(x => rect(8 + x * 16.5, 8 + y * 16.5, 15, 15, (x + y) % 3 ? cream : sky, 1.5))).join('') +
      text(32, 21, 13, blue, '1') + text(15.5, 37.5, 13, red, '3') + dot(32, 32, 4.6, ink) + line('M32 25.5V38.5M25.5 32H38.5', ink, 1.8) +
      shape('M46 43L55 47L46 51Z', red) + line('M46 43V54', ink, 1.8)],
    guess: [blue, shape('M32 6L40 15H24Z', white) + text(32, 42, 27, white, '42') + shape('M32 58L40 49H24Z', white)],
    reaction: [red, dot(32, 32, 21, green) + shape('M35 15L21 35H31L28 49L43 28H33Z', white)],
    tower: [violet, [[14, 50, 36, sky], [14, 41, 36, blue], [17, 32, 32, sky], [17, 23, 28, blue], [28, 9, 28, yellow]]
      .map(([x, y, w, fill]) => rect(x, y, w, 9, fill)).join('') + rect(14, 59, 36, 5, blue)],
    rings: [sky, [0, 1, 2, 3].map(x => rect(x * 16, 48, 8, 8, brown) + rect(x * 16 + 8, 56, 8, 8, brown)).join('') + rect(0, 44, 64, 5, green) +
      `<ellipse cx="22" cy="25" rx="9" ry="11" fill="none" stroke="${yellow}" stroke-width="5"/><ellipse cx="46" cy="25" rx="5" ry="11" fill="none" stroke="${yellow}" stroke-width="5"/>`],
    blocks: [violet, cells([[1, 1, yellow], [1, 2, yellow], [1, 3, yellow], [2, 3, yellow], [2, 1, red], [3, 1, red], [3, 2, red], [4, 3, sky], [4, 4, sky], [3, 4, sky], [1, 4, green], [2, 4, green]], 10.2, 11.2)],
    moto: [cream, shape('M0 64V52Q18 38 34 48T64 40V64Z', ink) + dot(18, 40, 7, ink) + dot(18, 40, 3, cream) + dot(44, 38, 7, ink) + dot(44, 38, 3, cream) +
      line('M18 40L27 29H38L44 38M38 29L41 21H46', red, 4) + line('M24 24H31', ink, 4)],
    slot: [red, rect(7, 18, 50, 28, white, 3) + rect(23, 18, 1.6, 28, grey) + rect(39.4, 18, 1.6, 28, grey) +
      text(15.2, 40, 21, red, '7') + text(31.8, 40, 21, red, '7') + text(48.6, 40, 21, red, '7') + rect(7, 52, 50, 4, yellow, 2)],
    plinko: [night, [1, 2, 3, 4].flatMap(row => Array.from({ length: row + 1 }, (_, i) => dot(32 + (i - row / 2) * 12, 6 + row * 10, 2.2, grey))).join('') + dot(38, 20, 4.6, yellow) +
      [red, yellow, green, yellow, red].map((fill, i) => rect(3 + i * 11.8, 54, 10.6, 10, fill)).join('')],
    synth: [night, dot(32, 34, 22, blue) + shape('M32 34V12A22 22 0 0 1 46 51Z', green) + dot(32, 34, 8, ink) + shape('M26 6H38L32 17Z', yellow)],
    rocket: [night, dot(12, 14, 1.4, white) + dot(28, 9, 1.4, white) + dot(54, 44, 1.4, white) + dot(9, 32, 1.4, white) + line('M8 56Q28 54 38 32', yellow, 3.5) +
      `<g transform="rotate(32 43 22)">${shape('M43 8Q51 16 49 31H37Q35 16 43 8Z', white) + shape('M37 23L31 33H37ZM49 23L55 33H49Z', red) + dot(43, 20, 3, blue)}</g>`],
    roulette: [cream, dot(32, 32, 24, grey) + dot(32, 32, 3, ink) + ring(1)],
    coin: [green, dot(32, 32, 21, yellow) + `<circle cx="32" cy="32" r="16" fill="none" stroke="${brown}" stroke-width="1.8"/>` + text(32, 40, 23, brown, '1')],
    blackjack: [green, turned(-9, card(12, 15, 'A', red)) + turned(8, card(28, 15, 'J', ink))],
    poker: [red, dot(32, 32, 23, white) + [0, 60, 120].map(a => turned(a, rect(28, 9, 8, 46, ink))).join('') + dot(32, 32, 15.5, white) +
      shape('M32 21Q23 30 23 35A4.6 4.6 0 0 0 31 37L29 43H35L33 37A4.6 4.6 0 0 0 41 35Q41 30 32 21Z', ink)],
    rps: [yellow, rect(8, 8, 21, 26, white, 2) + line('M13 15H24M13 21H24', grey, 2) + shape('M37 12L50 8L58 19L52 29L39 27Z', grey) +
      line('M23 51L41 31M42 51L24 31', ink, 4) + `<circle cx="21" cy="52" r="4" fill="none" stroke="${red}" stroke-width="3.5"/><circle cx="44" cy="52" r="4" fill="none" stroke="${red}" stroke-width="3.5"/>`],
    ttt: [cream, line('M24 9V55M40 9V55M9 24H55M9 40H55', ink, 2.6) + line('M28 28L36 36M36 28L28 36M44 12L52 20M52 12L44 20M12 44L20 52M20 44L12 52', red, 3.6) +
      `<circle cx="16" cy="16" r="4.6" fill="none" stroke="${blue}" stroke-width="3.6"/><circle cx="48" cy="48" r="4.6" fill="none" stroke="${blue}" stroke-width="3.6"/>`],
    checkers: [brown, board(brown, cream) + dot(24, 8, 6, ink) + dot(56, 8, 6, ink) + dot(40, 24, 6, ink) + dot(24, 40, 6, white) + dot(8, 56, 6, white) + dot(40, 56, 6, white)],
    pong: [blue, line('M32 6V58', white, 1.6) + rect(8, 14, 5, 20, white, 1) + rect(51, 32, 5, 20, white, 1) + dot(25, 38, 4.4, yellow)],
    combogame: [night, turned(45, rect(29.5, 5, 5, 38, cream, 1) + rect(23, 42, 18, 4, yellow, 1) + rect(29.5, 46, 5, 11, red, 1)) +
      turned(-45, rect(29.5, 5, 5, 38, sky, 1) + rect(23, 42, 18, 4, yellow, 1) + rect(29.5, 46, 5, 11, red, 1))],
    quizgame: [yellow, text(32, 50, 50, ink, '?')],
    millionaire: [blue, [ink, ink, yellow, ink].map((fill, i) => shape(`M4 ${15.5 + i * 11.5}l5-4.5h46l5 4.5l-5 4.5h-46z`, fill)).join('')],
    draw: [white, line('M8 24Q18 6 26 22T44 20', blue, 4) + line('M8 50Q20 38 30 48', red, 4) +
      `<g transform="rotate(40 44 42)">${rect(39, 20, 10, 30, yellow) + shape('M39 50H49L44 59Z', cream) + shape('M42.2 55.6H45.8L44 59Z', ink) + rect(39, 16, 10, 5, red)}</g>`],
    bship: [blue, line('M21.3 0V64M42.6 0V64M0 21.3H64M0 42.6H64', sky, .8) + rect(4, 25, 35, 14, white, 7) + line('M48 48L58 58M58 48L48 58', red, 4) + dot(32, 32, 3, red) + dot(10.6, 53, 2.4, sky) + dot(53, 10.6, 2.4, sky)],
    chess: [cream, board(brown, cream) + dot(32, 19, 8, ink) + shape('M28 24H36L40 47H24Z', ink) + rect(19, 46, 26, 8, ink, 2)],
    mafia: [grey, shape('M17 36L20 16Q32 22 44 16L47 36Z', ink) + rect(16.4, 30, 31.2, 6.5, red) + `<ellipse cx="32" cy="40" rx="27" ry="6.5" fill="${ink}"/>`],
    wordgame: [green, [['К', 7, 24], ['О', 24, 24], ['Т', 41, 24], ['Р', 24, 7], ['Т', 24, 41]].map(([c, x, y]) => rect(x, y, 16, 16, cream, 2) + text(x + 8, y + 12.8, 13, ink, c)).join('')],
    iduel: [red, rect(32, 0, 32, 64, blue) + shape('M7 24L16 17L27 21L28 37L18 45L7 38Z', cream) + turned(8, rect(38, 18, 17, 25, white, 1.5) + line('M42 25H51M42 31H51', grey, 1.8))],
    year: [yellow, rect(10, 36, 11, 18, ink) + rect(26.5, 26, 11, 28, red) + rect(43, 12, 11, 42, ink)],
    advent: [red, rect(12, 26, 40, 28, white, 2) + rect(9, 19, 46, 10, cream, 2) + rect(28, 19, 8, 35, green) + line('M32 18Q18 16 21 8Q30 7 32 18Q34 7 43 8Q46 16 32 18', green, 4)],
    boost: [violet, shape('M36 7L15 36H29L25 57L49 26H34Z', yellow)],
    idea: [blue, dot(32, 26, 15, yellow) + rect(25, 38, 14, 7, yellow) + rect(25, 47, 14, 3.4, white) + rect(28, 52, 8, 3.4, white)],
    cake: [sky, rect(12, 32, 40, 22, brown, 2) + rect(12, 32, 40, 8, white, 2) + rect(30, 18, 4, 14, red) + dot(32, 13, 3.4, yellow)],
    pumpkin: [night, `<ellipse cx="32" cy="37" rx="23" ry="18" fill="${yellow}"/>` + rect(29, 12, 6, 10, green) + shape('M18 35L28 35L23 28ZM36 35L46 35L41 28ZM18 42H46L40 48L36 45L32 49L28 45L24 48Z', ink)],
    channel: [blue, shape('M12 26L38 14V48L12 37Z', white) + rect(38, 26, 6, 10, red) + rect(17, 38, 8, 14, white, 1) + line('M50 22L55 18M51 31H57M50 40L55 44', yellow, 3.4)],
    tools: [grey, turned(45, rect(28, 22, 8, 36, cream, 2) + rect(18, 8, 28, 15, ink, 2))]
  };
})();

/** Обложка игры; у игры без рисунка на её месте эмодзи. */
function cover(key, emoji) {
  const node = el('span', 'cover');
  if (key === 'petrik') {
    const photo = el('img');
    photo.src = 'petrik/look.webp';
    photo.alt = '';
    node.classList.add('photo');
    node.appendChild(photo);
  } else if (COVERS[key]) {
    node.style.background = COVERS[key][0];
    node.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${COVERS[key][1]}</svg>`;
  } else {
    node.textContent = emoji;
  }
  return node;
}
