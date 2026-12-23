/// <reference types="vite/client" />

// pdfjs-dist 4.10.38 的包内未导出 `legacy/build/pdf.mjs` 的类型声明路径，
// 这里显式转发到主入口类型，避免 tsc 报「找不到模块声明」。
declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist';
}
