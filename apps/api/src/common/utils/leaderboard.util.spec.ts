import { parseExcludedIds } from './leaderboard.util';

describe('parseExcludedIds', () => {
  it('passes through a JSON array of ids', () => {
    expect(parseExcludedIds(['a1', 'b2'])).toEqual(['a1', 'b2']);
  });

  it('splits the comma-separated string the admin text field writes', () => {
    expect(parseExcludedIds('a1, b2,c3')).toEqual(['a1', 'b2', 'c3']);
    expect(parseExcludedIds('a1 b2')).toEqual(['a1', 'b2']);
    expect(parseExcludedIds('')).toEqual([]);
  });

  it('ignores everything else', () => {
    expect(parseExcludedIds(null)).toEqual([]);
    expect(parseExcludedIds(42)).toEqual([]);
    expect(parseExcludedIds({})).toEqual([]);
  });
});
