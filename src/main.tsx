import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/base-shared.css';
import './styles/mobile.css';
import './styles/app.css';
import { App } from './App';

/** 应用入口：挂载到 index.html 的 #mobile-root 节点 */
ReactDOM.createRoot(document.getElementById('mobile-root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
