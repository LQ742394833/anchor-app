import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  buildBackupFileName,
  buildBackupPayload,
  parseBackupText,
} from '@/lib/backup';
import { createEmptyWorkspace } from '@/domain/merge';
import { DEFAULT_PREFS } from '@/storage/db';

/** 构造一份最小合法工作区（空数据 + 默认偏好） */
function minimalPayload() {
  return buildBackupPayload({
    workspace: createEmptyWorkspace('2026-12-24'),
    docsTree: [],
    pinnedDocs: [],
    prefs: DEFAULT_PREFS,
    now: new Date('2026-12-24T03:04:05.000Z').getTime(),
  });
}

describe('backup 工作区备份', () => {
  it('载荷包含格式标识/版本，且不包含同步配置与令牌', () => {
    const payload = minimalPayload();
    expect(payload.format).toBe(BACKUP_FORMAT);
    expect(payload.version).toBe(BACKUP_VERSION);
    // 载荷里不应出现任何同步配置字段（令牌绝不落备份文件）
    expect(Object.keys(payload)).not.toContain('syncConfig');
    expect(Object.keys(payload)).not.toContain('token');
    const json = JSON.stringify(payload).toLowerCase();
    expect(json).not.toContain('token');
  });

  it('文件名按本地时间拼接 YYYYMMDD-HHmmss', () => {
    const name = buildBackupFileName(new Date(2026, 11, 24, 9, 5, 3).getTime());
    expect(name).toBe('anchor-backup-20261224-090503.json');
  });

  it('合法备份文本可解析回同结构载荷', () => {
    const payload = minimalPayload();
    const parsed = parseBackupText(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.version).toBe(BACKUP_VERSION);
      expect(parsed.payload.workspace.tasks).toEqual([]);
      expect(parsed.payload.prefs).toEqual(DEFAULT_PREFS);
    }
  });

  it('非 JSON / 空内容被拒绝且给出可读原因', () => {
    expect(parseBackupText('').ok).toBe(false);
    const bad = parseBackupText('not json');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('JSON');
  });

  it('格式标识不符与版本过高被拒绝', () => {
    const wrongFormat = parseBackupText(JSON.stringify({ format: 'other', version: 1 }));
    expect(wrongFormat.ok).toBe(false);
    if (!wrongFormat.ok) expect(wrongFormat.error).toContain('锚点');

    const tooNew = parseBackupText(
      JSON.stringify({ ...minimalPayload(), version: BACKUP_VERSION + 1 }),
    );
    expect(tooNew.ok).toBe(false);
    if (!tooNew.ok) expect(tooNew.error).toContain('版本过高');
  });

  it('工作区缺少必需数组字段时拒绝恢复', () => {
    const payload = minimalPayload();
    const broken = {
      ...payload,
      workspace: { ...payload.workspace, tasks: undefined },
    };
    const parsed = parseBackupText(JSON.stringify(broken));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('待办');
  });
});
