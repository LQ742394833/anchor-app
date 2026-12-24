import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import './styles/base-shared.css';
import './styles/mobile.css';
import './styles/app.css';
import { App } from './App';

/**
 * 启动成功标记组件：应用首次提交渲染后写入 window.__anchorBooted。
 * index.html 的首帧兜底脚本据此判断应用是否已正常运行，未置位时才展示错误诊断页。
 */
function BootMarker() {
  useEffect(() => {
    (window as unknown as { __anchorBooted?: boolean }).__anchorBooted = true;
  }, []);
  return null;
}

// 兼容性闸门：index.html 首帧脚本检测到系统 WebView 过旧时置位 __anchorCompatBlocked，
// 此时保留脚本已渲染的诊断页，不再挂载 React（否则会覆盖诊断页，且界面在该内核上无法正常渲染）。
const compatBlocked = Boolean((window as unknown as { __anchorCompatBlocked?: boolean }).__anchorCompatBlocked);

if (!compatBlocked) {
  /** 应用入口：挂载到 index.html 的 #mobile-root 节点 */
  ReactDOM.createRoot(document.getElementById('mobile-root')!).render(
    <React.StrictMode>
      <App />
      <BootMarker />
    </React.StrictMode>,
  );
}
