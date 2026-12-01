import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // 内置 Skill 直接引用仓库根目录 skills/ 下的 SKILL.md，开发服务器需要允许读取上一级目录
  server: { fs: { allow: ['..'] } },
});
