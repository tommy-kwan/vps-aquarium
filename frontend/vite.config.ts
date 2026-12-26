import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const apiPort = env.AQUARIUM_PORT || '8080';
  const apiTarget = `http://127.0.0.1:${apiPort}`;

  return {
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
    },
    server: {
      proxy: {
        '/api': apiTarget,
        '/healthz': apiTarget,
      },
    },
  };
});
