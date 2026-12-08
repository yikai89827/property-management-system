import { compactRoomNo, isRoomNoMatch, normalizeRoomNo, roomNoLookupCandidates } from '@pms/shared';

describe('房号规范化与匹配', () => {
  it('栋/幢/- 写法归一', () => {
    expect(normalizeRoomNo('15栋203204205')).toBe('15-203204205');
    expect(normalizeRoomNo('15幢203204205')).toBe('15-203204205');
    expect(normalizeRoomNo('15-203204205')).toBe('15-203204205');
    expect(normalizeRoomNo(' 15栋 203204205 ')).toBe('15-203204205');
  });

  it('候选写法覆盖交房查询常见输入', () => {
    const list = roomNoLookupCandidates('15栋203204205');
    expect(list).toEqual(expect.arrayContaining(['15栋203204205', '15-203204205', '15203204205']));
  });

  it('门面连号与不同分隔符可互相命中', () => {
    expect(isRoomNoMatch('15栋203204205', '15-203204205')).toBe(true);
    expect(isRoomNoMatch('15栋203204205', '15203204205')).toBe(true);
    expect(compactRoomNo('15栋203')).toBe('15203');
  });
});
