import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // esbuild minify (default) + tree-shaking aktif otomatis di production.
    target: 'es2019',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        index: 'index.html',
        designDemo: 'demo-desain.html',
        printPressDemo: 'demo-print-press.html',
      },
      output: {
        // Pisahkan library berat ke chunk sendiri supaya:
        //  • bundle awal kecil (cepat di iPhone)
        //  • library yang jarang berubah bisa di-cache browser jangka panjang
        manualChunks: {
          // Let Rollup separate shared React from the lazy dashboard.
          // Grouping Recharts with its dependencies pulled it into every entry.
          supabase: ['@supabase/supabase-js'],
          xlsx: ['xlsx'],
          canvas: ['html2canvas'],
        },
      },
    },
  },
})
