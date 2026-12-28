import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { FullScreenPage, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useWorkbench } from '@/store/workbench';
import { formatClock, todayStr } from '@/domain/date';
import { normalizeRepoPath } from '@/sync/repoPath';
import {
  SYNC_PROVIDER_LABEL,
  SYNC_PROVIDERS,
  type SyncConfig,
  type SyncProvider,
} from '@/app-types';

/** 各数据源的界面文案：仓库路径提示、令牌说明、通道说明（随 provider 切换） */
const PROVIDER_META: Record<
  SyncProvider,
  {
    repoLabel: string;
    repoPlaceholder: string;
    repoHint: string;
    tokenLabel: string;
    tokenHint: string;
    channel: string;
  }
> = {
  gitee: {
    repoLabel: '仓库路径 (owner/repo)',
    repoPlaceholder: 'xiaoaijun/my-daily-report',
    repoHint:
      '填写与 PC 端 Anchor 同步数据同一个仓库（owner/repo），可直接粘贴完整 Gitee 地址会自动截取；不要填源码仓库。',
    tokenLabel: 'Gitee 私人令牌 (Private Token)',
    tokenHint:
      '令牌只存在本机（IndexedDB + 本地镜像），不随同步写入仓库；只读场景需要 projects 权限，编辑文档需要额外权限。',
    channel: '浏览器 / PWA 走同源边缘代理，原生端走 Capacitor 直连',
  },
  github: {
    repoLabel: '仓库路径 (owner/repo)',
    repoPlaceholder: 'your-name/anchor-data',
    repoHint:
      '填写同步数据仓库（owner/repo），可直接粘贴完整 GitHub 地址会自动截取；不要填源码仓库。超过 1MB 的文件会自动改走 Git Data API 写入。',
    tokenLabel: 'GitHub 访问令牌 (Fine-grained PAT)',
    tokenHint:
      '令牌只存在本机；Fine-grained token 需为该仓库授予 Contents 读写权限（Read and write），Classic token 需 repo 权限。',
    channel: '浏览器与原生端均直连 api.github.com（GitHub 官方支持 CORS）',
  },
  gitlab: {
    repoLabel: '项目路径 (group/sub/repo)',
    repoPlaceholder: 'my-group/sub-group/anchor-data',
    repoHint:
      '填写项目完整路径（支持多级组 group/sub/repo），可直接粘贴完整 GitLab 地址会自动截取；目前仅支持 gitlab.com，不支持自建实例。',
    tokenLabel: 'GitLab 访问令牌 (Personal Access Token)',
    tokenHint:
      '令牌只存在本机；需要该项目的 read_repository 与 write_repository 权限（或 api 权限）。',
    channel: '浏览器与原生端均直连 gitlab.com/api/v4（GitLab 支持 CORS）',
  },
};

/** 测试连接的结果状态 */
type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; message: string }
  | { kind: 'err'; message: string };

/**
 * 远程同步设置抽屉（Gitee / GitHub / GitLab 三数据源）：
 * - 数据源三选一（切换后按数据源重置仓库路径与测试结果）；
 * - 仓库路径 / 分支 / 私人令牌 / 自动拉取与自动推送开关（文案随数据源切换）；
 * - 测试连接、立即双向同步、显示上次同步时间与待推送队列；
 * - 危险操作：清除本地令牌与全部本地缓存（二次确认）。
 */
export function SyncSheet(props: { open: boolean; onClose: () => void; onWiped: () => void }) {
  const { open, onClose, onWiped } = props;
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const syncState = useWorkbench((s) => s.syncState);
  const syncing = useWorkbench((s) => s.syncing);
  const syncError = useWorkbench((s) => s.syncError);
  const lastOutcome = useWorkbench((s) => s.lastOutcome);
  const saveSyncSettings = useWorkbench((s) => s.saveSyncSettings);
  const testSync = useWorkbench((s) => s.testSync);
  const syncNow = useWorkbench((s) => s.syncNow);
  const clearSyncError = useWorkbench((s) => s.clearSyncError);
  const wipeAllLocalData = useWorkbench((s) => s.wipeAllLocalData);
  const showToast = useWorkbench((s) => s.showToast);

  const [form, setForm] = useState<SyncConfig>(syncConfig);
  const [testState, setTestState] = useState<TestState>({ kind: 'idle' });
  const [confirmWipe, setConfirmWipe] = useState(false);
  // 令牌明文显示开关：对齐 PC 端「眼睛图标」，移动端复制粘贴令牌更友好；每次打开抽屉默认掩码
  const [showToken, setShowToken] = useState(false);
  /**
   * 是否正在由表单自身写回配置：自动保存会经 store 回写 `syncConfig`，
   * 若不区分来源，外部 effect 会用「已落盘值」覆盖正在输入的表单（如仓库路径归一化后光标跳动）。
   */
  const selfWritingRef = useRef(false);

  // 每次打开用当前已保存配置重置表单；同步配置在 hydrate 后才就绪，
  // 因此依赖 syncConfig 以覆盖「打开抽屉时本地存储还没读完」的时序。
  useEffect(() => {
    if (!open) return;
    // 自身自动保存触发的 syncConfig 更新不回灌表单，避免打断输入
    if (selfWritingRef.current) {
      selfWritingRef.current = false;
      return;
    }
    setForm(syncConfig);
    setTestState({ kind: 'idle' });
    setConfirmWipe(false);
    setShowToken(false);
  }, [open, syncConfig]);

  // 关闭时复位自身写入标记，保证下次打开正常回灌最新配置
  useEffect(() => {
    if (open) return;
    selfWritingRef.current = false;
  }, [open]);

  /** 表单改动：即时落盘（自动保存），并清空上一次测试结果；输入框的落盘在失焦时触发，避免输入中途打断 */
  function patch(p: Partial<SyncConfig>) {
    setForm((prev) => ({ ...prev, ...p }));
    if (testState.kind !== 'idle') setTestState({ kind: 'idle' });
  }

  /** 开关类改动（无输入法中间态）：改动即落盘 */
  function patchAndSave(p: Partial<SyncConfig>) {
    patch(p);
    const next = { ...form, ...p };
    autoSave(next);
  }

  /** 切换数据源：立即落盘，并清空上一次测试结果（不同平台 API 不通用） */
  function handleProviderChange(provider: SyncProvider) {
    if (provider === form.provider) return;
    const next: SyncConfig = { ...form, provider };
    setForm(next);
    setTestState({ kind: 'idle' });
    selfWritingRef.current = true;
    void saveSyncSettings(next).catch(() => {
      selfWritingRef.current = false;
    });
  }

  /** 失焦时自动保存：统一归一化仓库路径后写入本机（无需「保存配置」按钮） */
  function autoSave(nextForm?: SyncConfig) {
    const src = nextForm ?? form;
    const normalized: SyncConfig = { ...src, repo: normalizeRepoPath(src.repo, src.provider) };
    if (normalized.repo !== src.repo) setForm(normalized);
    selfWritingRef.current = true;
    void saveSyncSettings(normalized).catch(() => {
      // 写入失败时允许外部配置再次回灌表单
      selfWritingRef.current = false;
    });
  }

  async function handleTest() {
    setTestState({ kind: 'testing' });
    // 与解析同款归一化：允许用户直接粘贴完整仓库地址（按当前数据源剥离域名前缀）
    const normalized = { ...form, repo: normalizeRepoPath(form.repo, form.provider) };
    const res = await testSync(normalized);
    if (res.ok) {
      setForm(normalized);
      // 连接成功即落盘（与表单即时自动保存一致，这里补一次归一化后的仓库路径）
      autoSave(normalized);
      setTestState({ kind: 'ok', message: `连接成功：分支 ${res.branch}（配置已自动保存）` });
    } else {
      setTestState({ kind: 'err', message: res.message });
    }
  }

  async function handleSyncNow() {
    // 同步前把当前表单再落盘一次，避免用户刚输入仓库路径还未失焦即点同步
    const normalized = { ...form, repo: normalizeRepoPath(form.repo, form.provider) };
    setForm(normalized);
    selfWritingRef.current = true;
    await saveSyncSettings(normalized);
    const ok = await syncNow();
    if (ok) {
      showToast('同步完成');
    } else {
      showToast('同步失败，请查看下方错误信息', 'err');
    }
  }

  async function handleWipe() {
    await wipeAllLocalData();
    setConfirmWipe(false);
    showToast('已清除本地数据');
    onWiped();
    onClose();
  }

  const pendingCount = syncState.dirtyShards?.length ?? 0;
  const providerLabel = SYNC_PROVIDER_LABEL[form.provider] ?? SYNC_PROVIDER_LABEL.gitee;
  const meta = PROVIDER_META[form.provider] ?? PROVIDER_META.gitee;

  return (
    <>
      <FullScreenPage
        open={open}
        onClose={() => {
          // 关闭前把当前表单落盘一次：此前仅在失焦时自动保存，直接点返回可能丢失刚输入的仓库/令牌
          autoSave();
          onClose();
        }}
        label="同步设置"
      >
        <SheetHeader
          title={`${providerLabel} 远程同步设置`}
          onCancel={onClose}
          cancelText="关闭"
        />

        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px calc(24px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* 当前状态信息卡 */}
          <div
            className="ap-card"
            style={{
              padding: '12px 14px',
              fontSize: 'calc(12px * var(--fs))',
              lineHeight: 1.7,
              color: 'var(--text-2)',
              background: 'var(--bg-subtle)',
              boxShadow: 'none',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <div>
              当前通道：
              <strong style={{ color: 'var(--text-1)' }}>{meta.channel}</strong>
            </div>
            <div>
              上次同步：
              {syncState.lastSyncAt
                ? `${formatClock(syncState.lastSyncAt, 'zh', todayStr())}${lastOutcome ? ` · 拉取 ${lastOutcome.pulled.length} / 推送 ${lastOutcome.pushed.length} · ${lastOutcome.durationMs}ms` : ''}`
                : '尚未同步'}
            </div>
            <div>
              待推送队列：
              <span className="ap-din" style={{ color: 'var(--accent)', fontWeight: 700 }}>
                {pendingCount}
              </span>{' '}
              个分片（{syncState.dirtyShards.map((f) => f).join('、') || '无'}）
              {(syncState.dirtyDocs?.length ?? 0) > 0 && (
                <>
                  {' '}
                  · 文档 {syncState.dirtyDocs.length} 篇（{syncState.dirtyDocs.join('、')}）
                </>
              )}
            </div>
            {(lastOutcome?.conflicts?.length ?? 0) > 0 && (
              <div style={{ color: 'var(--status-orange)' }}>
                上次同步生成冲突副本 {lastOutcome!.conflicts.length} 篇：
                {lastOutcome!.conflicts.join('、')}
              </div>
            )}
            {syncState.lastHeadSha && (
              <div className="ap-din">
                远端 HEAD：{syncState.lastHeadSha.slice(0, 10)}
              </div>
            )}
          </div>

          {syncError && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                fontSize: 'calc(12.5px * var(--fs))',
                lineHeight: 1.6,
                background: 'var(--status-red-soft)',
                border: '1px solid var(--status-red-line)',
                color: 'var(--status-red)',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <XCircle size={15} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1, wordBreak: 'break-word' }}>{syncError}</div>
              <button
                type="button"
                onClick={clearSyncError}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: 'var(--status-red)',
                  fontSize: 'calc(12px * var(--fs))',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                知道了
              </button>
            </div>
          )}

          {/* 数据源三选一：Gitee / GitHub / GitLab */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
              数据源
            </span>
            <div
              className="ap-lg ap-lg-field"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                padding: 3,
                borderRadius: 11,
              }}
            >
              {SYNC_PROVIDERS.map((p) => {
                const active = form.provider === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleProviderChange(p)}
                    className={active ? 'ap-lg ap-lg-lens' : undefined}
                    style={{
                      border: 0,
                      background: 'transparent',
                      padding: '6px 0',
                      borderRadius: 8,
                      fontSize: 'calc(13px * var(--fs))',
                      fontWeight: 600,
                      cursor: 'pointer',
                      color: active ? 'var(--text-1)' : 'var(--text-3)',
                      transition: 'color 160ms var(--ease)',
                    }}
                  >
                    {SYNC_PROVIDER_LABEL[p]}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label htmlFor="sync-repo" style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
              {meta.repoLabel}
            </label>
            <input
              id="sync-repo"
              className="ap-input"
              value={form.repo}
              onChange={(e) => patch({ repo: e.target.value })}
              onBlur={() => autoSave()}
              placeholder={meta.repoPlaceholder}
              autoComplete="off"
              spellCheck={false}
              style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
            />
            <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.6 }}>
              {meta.repoHint}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <label htmlFor="sync-branch" style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
                同步分支
              </label>
              <input
                id="sync-branch"
                className="ap-input ap-din"
                value={form.branch}
                onChange={(e) => patch({ branch: e.target.value })}
                onBlur={() => autoSave()}
                placeholder="main"
                autoComplete="off"
                spellCheck={false}
                style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>同步模式</span>
              <div
                style={{
                  minHeight: 38,
                  borderRadius: 10,
                  padding: '0 10px',
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: 'calc(12px * var(--fs))',
                  color: 'var(--text-3)',
                  background: 'var(--bg-subtle)',
                  border: '0.5px solid var(--hairline-soft)',
                }}
              >
                {form.autoPull ? '自动拉取' : '手动拉取'} · {form.autoPush ? '自动推送' : '手动推送'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label htmlFor="sync-token" style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
              {meta.tokenLabel}
            </label>
            <div style={{ position: 'relative', width: '100%' }}>
              <input
                id="sync-token"
                className="ap-input"
                type={showToken ? 'text' : 'password'}
                value={form.token}
                onChange={(e) => patch({ token: e.target.value })}
                onBlur={() => autoSave()}
                placeholder="令牌仅保存在本机 IndexedDB"
                autoComplete={showToken ? 'off' : 'new-password'}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', paddingRight: 44 }}
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? '隐藏访问令牌' : '显示访问令牌'}
                title={showToken ? '隐藏访问令牌' : '显示访问令牌'}
                style={{
                  position: 'absolute',
                  right: 6,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  border: 0,
                  background: 'transparent',
                  color: showToken ? 'var(--accent)' : 'var(--text-3)',
                  cursor: 'pointer',
                }}
              >
                {showToken ? <EyeOff size={16} strokeWidth={2} /> : <Eye size={16} strokeWidth={2} />}
              </button>
            </div>
            <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.6 }}>
              {meta.tokenHint}
            </div>
          </div>

          {/* 同步开关 */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              border: '0.5px solid var(--hairline-soft)',
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 'calc(13px * var(--fs))',
                color: 'var(--text-1)',
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontWeight: 500 }}>回到前台 / 联网时自动拉取</span>
                <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
                  距上次同步超过 5 分钟才会静默触发
                </span>
              </span>
              <input
                type="checkbox"
                checked={form.autoPull}
                onChange={(e) => patchAndSave({ autoPull: e.target.checked })}
                style={{ width: 18, height: 18, accentColor: 'var(--accent)' }}
              />
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 'calc(13px * var(--fs))',
                color: 'var(--text-1)',
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontWeight: 500 }}>本地修改后自动推送</span>
                <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
                  关闭时仅在手动同步时推送脏分片
                </span>
              </span>
              <input
                type="checkbox"
                checked={form.autoPush}
                onChange={(e) => patchAndSave({ autoPush: e.target.checked })}
                style={{ width: 18, height: 18, accentColor: 'var(--accent)' }}
              />
            </label>
          </div>

          {/* 测试结果 */}
          {testState.kind !== 'idle' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(12.5px * var(--fs))',
                lineHeight: 1.6,
                color: testState.kind === 'ok' ? 'var(--status-green)' : testState.kind === 'err' ? 'var(--status-red)' : 'var(--text-3)',
              }}
            >
              {testState.kind === 'testing' && (
                <>
                  <Loader2 size={14} strokeWidth={2} className="ap-spin" />
                  正在测试仓库连接…
                </>
              )}
              {testState.kind === 'ok' && (
                <>
                  <CheckCircle2 size={14} strokeWidth={2} />
                  {testState.message}
                </>
              )}
              {testState.kind === 'err' && (
                <>
                  <XCircle size={14} strokeWidth={2} />
                  {testState.message}
                </>
              )}
            </div>
          )}

          {/* 操作按钮行：左侧「测试连接」窄按钮 + 右侧主按钮「立即双向同步」（改动自动保存，无需保存按钮） */}
          <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, marginTop: 2 }}>
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testState.kind === 'testing'}
              className="ap-btn ap-ease"
              style={{
                flex: '0 0 auto',
                minWidth: 88,
                border: 0,
                padding: '12px 14px',
                borderRadius: 12,
                fontSize: 'calc(12.5px * var(--fs))',
                fontWeight: 600,
                background: 'var(--bg-subtle)',
                color: 'var(--text-1)',
                cursor: testState.kind === 'testing' ? 'default' : 'pointer',
                opacity: testState.kind === 'testing' ? 0.7 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                whiteSpace: 'nowrap',
              }}
            >
              {testState.kind === 'testing' && <Loader2 size={14} strokeWidth={2} className="ap-spin" />}
              测试连接
            </button>
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              disabled={syncing}
              className="ap-btn-primary ap-ease"
              style={{
                flex: 1,
                minWidth: 0,
                border: 0,
                padding: 12,
                borderRadius: 12,
                fontSize: 'calc(13.5px * var(--fs))',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: syncing ? 'default' : 'pointer',
                opacity: syncing ? 0.7 : 1,
              }}
            >
              {syncing ? (
                <Loader2 size={16} strokeWidth={2} className="ap-spin" />
              ) : (
                <RefreshCw size={16} strokeWidth={2} />
              )}
              {syncing ? '正在双向同步…' : '立即双向同步'}
            </button>
          </div>

          {/* 危险区：清除本地令牌与全部本地缓存 */}
          <div
            style={{
              marginTop: 8,
              paddingTop: 12,
              borderTop: '0.5px solid var(--hairline-soft)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--status-red)' }}>危险操作</div>
            <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.6 }}>
              清除后会删除本机 IndexedDB 中的工作区快照、同步令牌、知识库目录与偏好设置，
              <strong style={{ color: 'var(--text-2)' }}>不影响 {providerLabel} 仓库与 PC 端数据</strong>；清除后需重新配置同步并重新拉取。
            </div>
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              style={{
                border: 0,
                padding: '10px 0',
                borderRadius: 10,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                background: 'var(--status-red-soft)',
                color: 'var(--status-red)',
                cursor: 'pointer',
              }}
            >
              清除本地令牌与全部本地数据
            </button>
          </div>
        </div>
      </FullScreenPage>

      <ConfirmDialog
        open={confirmWipe}
        title="清除本地令牌与全部本地数据？"
        message={`将清空本机 IndexedDB 中的工作区快照、同步令牌、知识库目录索引与偏好设置，并重置界面主题为默认。此操作不可撤销，但不会修改 ${providerLabel} 仓库与 PC 端数据。`}
        confirmText="确认清除"
        danger
        onConfirm={() => void handleWipe()}
        onCancel={() => setConfirmWipe(false)}
      />
    </>
  );
}
