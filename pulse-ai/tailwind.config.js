/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#070808', 900: '#0c0d0e', 850: '#111314', 800: '#16191a', 700: '#202425', 600: '#2c3133' },
        mist: { 100: '#eef1ef', 300: '#b9c0bc', 400: '#8d9590', 500: '#666e69', 600: '#4a514d' },
        pulse: { 300: '#8fe3b0', 400: '#5fd394', 500: '#3dba78', 600: '#2a8f5b', 900: '#0f2a1c' },
        amber: { 400: '#e3b65f' },
        rose: { 400: '#e07a6f' },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Inter"', '"Segoe UI"', 'Roboto', 'sans-serif'],
        display: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Display"', '"Inter"', '"Segoe UI"', 'sans-serif'],
      },
      letterSpacing: { label: '0.14em' },
    },
  },
  plugins: [],
};
