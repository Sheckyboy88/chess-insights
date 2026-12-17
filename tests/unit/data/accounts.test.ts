// The accounts a report is made from, and how an address names them: `u` for chess.com, as it
// always has, `l` for Lichess and `p` for a PGN file, up to four accounts in any mix.

import { describe, expect, it } from 'vitest';
import {
  askedFor,
  cleanName,
  isName,
  keyOf,
  MAX_ACCOUNTS,
  PARAM,
  queryOf,
  sameCareer,
  SITE_LABEL,
  type Account,
} from '../../../src/data/accounts.ts';

const HEX = '0123456789abcdef';
const chessCom = (name: string): Account => ({ site: 'chess.com', name });
const lichess = (name: string): Account => ({ site: 'lichess', name });
const file = (name: string): Account => ({ site: 'file', name });

describe('the accounts an address asks for', () => {
  it('reads `u` as chess.com, `l` as Lichess and `p` as a file, in the order the address gives them', () => {
    expect(askedFor(`?l=DrNykterstein&u=Hikaru&p=${HEX.toUpperCase()}`)).toEqual({
      career: [lichess('drnykterstein'), chessCom('hikaru'), file(HEX)],
    });
    expect(PARAM).toEqual({ 'chess.com': 'u', lichess: 'l', file: 'p' });
  });

  it('opens what `?u=` opened before step 3: one chess.com account', () => {
    expect(askedFor('?u=hikaru')).toEqual({ career: [chessCom('hikaru')] });
  });

  it('reads a pasted profile address of the right site, a leading @, and any case', () => {
    expect(askedFor('?u=https://www.chess.com/member/Hikaru')).toEqual({ career: [chessCom('hikaru')] });
    expect(askedFor('?l=https://lichess.org/@/DrNykterstein')).toEqual({
      career: [lichess('drnykterstein')],
    });
    expect(askedFor('?u=%40Hikaru&l=%40Hikaru')).toEqual({ career: [chessCom('hikaru'), lichess('hikaru')] });
  });

  it('counts an account named twice once, whatever the case, and a name on two sites as two accounts', () => {
    expect(askedFor('?u=hikaru&l=hikaru&u=HIKARU&l=Hikaru')).toEqual({
      career: [chessCom('hikaru'), lichess('hikaru')],
    });
  });

  it(`takes the first ${MAX_ACCOUNTS} accounts and leaves the rest out`, () => {
    expect(MAX_ACCOUNTS).toBe(4);
    expect(askedFor(`?u=one1&l=two2&u=three3&p=${HEX}&l=five5`)).toEqual({
      career: [chessCom('one1'), lichess('two2'), chessCom('three3'), file(HEX)],
    });
    // A name given twice is not one of the four.
    expect(askedFor(`?u=one1&u=one1&l=two2&u=three3&p=${HEX}&l=five5`)).toEqual({
      career: [chessCom('one1'), lichess('two2'), chessCom('three3'), file(HEX)],
    });
  });

  it('says which site a name cannot be an account on, the first such, whatever else the address names', () => {
    expect(askedFor('?u=hikaru&l=x')).toEqual({ bad: 'lichess' });
    expect(askedFor('?u=two words&l=x')).toEqual({ bad: 'chess.com' });
    expect(askedFor('?p=not-sixteen-hex-digits')).toEqual({ bad: 'file' });
    expect(askedFor('?sample&u=x')).toEqual({ bad: 'chess.com' });
    // A chess.com address is no Lichess name.
    expect(askedFor('?l=https://www.chess.com/member/hikaru')).toEqual({ bad: 'lichess' });
  });

  it('opens the sample report for `?sample` when it names no account', () => {
    expect(askedFor('?sample')).toEqual({ sample: true });
    expect(askedFor('?sample=1&u=')).toEqual({ sample: true });
    expect(askedFor('?sample&u=hikaru')).toEqual({ career: [chessCom('hikaru')] });
  });

  it('asks for nothing, the home page, when it names nothing it knows', () => {
    for (const search of ['', '?', '?u=', '?q=hikaru', '?U=hikaru', '?utm_source=mail'])
      expect(askedFor(search)).toBeNull();
  });
});

describe('an address for a career', () => {
  it('names each account by its site’s letter, in order', () => {
    expect(queryOf([chessCom('hikaru'), lichess('drnykterstein'), file(HEX)])).toBe(
      `u=hikaru&l=drnykterstein&p=${HEX}`,
    );
    expect(queryOf([])).toBe('');
  });

  it('is read back as the same career', () => {
    const careers = [
      [chessCom('hikaru')],
      [lichess('a-b_c'), chessCom('hikaru')],
      [file(HEX), lichess('drnykterstein'), chessCom('x1'), chessCom('y2')],
    ];
    for (const career of careers) expect(askedFor(`?${queryOf(career)}`)).toEqual({ career });
  });
});

describe('an account', () => {
  it('is filed in the store under its site and name', () => {
    expect([keyOf(chessCom('hikaru')), keyOf(lichess('drnykterstein')), keyOf(file(HEX))]).toEqual([
      'chess.com:hikaru',
      'lichess:drnykterstein',
      `file:${HEX}`,
    ]);
  });

  it('is named to a visitor by its site, as chess.com, Lichess or a PGN file', () => {
    expect(SITE_LABEL).toEqual({ 'chess.com': 'chess.com', lichess: 'Lichess', file: 'a PGN file' });
  });

  it('has a username of 2 to 30 letters, digits, "_" and "-", in lower case once cleaned', () => {
    for (const site of ['chess.com', 'lichess'] as const) {
      for (const good of ['ab', 'a-b_c', 'x'.repeat(30), '0123'])
        expect([site, good, isName(site, good)]).toEqual([site, good, true]);
      for (const bad of ['', 'a', 'x'.repeat(31), 'Ab', 'a b', 'a.b', 'ünïcode'])
        expect([site, bad, isName(site, bad)]).toEqual([site, bad, false]);
    }
  });

  it('is, for a file, named by 16 hex digits in lower case', () => {
    expect(isName('file', HEX)).toBe(true);
    for (const bad of [HEX.toUpperCase(), HEX.slice(1), `${HEX}0`, 'ghijklmnopqrstuv', 'hikaru'])
      expect([bad, isName('file', bad)]).toEqual([bad, false]);
    expect(cleanName('file', `  ${HEX.toUpperCase()} `)).toBe(HEX);
  });

  it('is cleaned of a pasted address only when the address is its own site’s', () => {
    expect(cleanName('lichess', ' https://lichess.org/@/DrNykterstein ')).toBe('drnykterstein');
    expect(cleanName('chess.com', 'https://www.chess.com/member/Hikaru')).toBe('hikaru');
    expect(cleanName('chess.com', 'https://lichess.org/@/DrNykterstein')).toBe(
      'https://lichess.org/@/drnykterstein',
    );
  });
});

describe('two careers', () => {
  it('are the same when they hold the same accounts in the same order', () => {
    const a = [chessCom('hikaru'), lichess('hikaru')];
    expect(sameCareer(a, [chessCom('hikaru'), lichess('hikaru')])).toBe(true);
    expect(sameCareer(a, [lichess('hikaru'), chessCom('hikaru')])).toBe(false);
    expect(sameCareer(a, [chessCom('hikaru')])).toBe(false);
    expect(sameCareer(a, [chessCom('hikaru'), chessCom('hikaru')])).toBe(false);
    expect(sameCareer([], [])).toBe(true);
  });
});
