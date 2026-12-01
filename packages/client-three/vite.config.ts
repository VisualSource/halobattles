import { defineConfig } from 'vite';

// serve the repo's assets/ (models/*.glb) at /
export default defineConfig({ publicDir: '../../assets' });
