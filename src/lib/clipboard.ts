/**
 * 剪贴板工具：统一封装「写入文本」能力。
 *
 * 适用场景：复制 Markdown 汇报、复制文档引用链接等。
 * 优先使用异步 Clipboard API（需安全上下文），不可用时回退到隐藏 textarea + execCommand。
 */

/** 复制文本到剪贴板，返回是否成功 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续尝试回退方案
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
