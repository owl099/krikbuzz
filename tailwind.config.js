/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/web/index.html', './src/web/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Usual side padding, plus whatever centres the content on a tablet (see --side in styles).
      spacing: { 'side-4': 'calc(1rem + var(--side))', 'side-5': 'calc(1.25rem + var(--side))', 'side-6': 'calc(1.5rem + var(--side))' },
      colors: {
        peacock: '#0F5461',
        'peacock-deep': '#083541',
        champagne: '#F2D7A6',
        ink: '#10242B',
        muted: '#53666C',
        soft: '#F3F5F4',
        line: '#DFE5E5',
        chip: '#E7ECEB',
        wicket: '#B3263F',
        four: '#3A57A6',
      },
      fontFamily: {
        khand: ['Khand', 'sans-serif'],
        mukta: ['Mukta', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        panel: '14px',
        btn: '12px',
        input: '10px',
      },
    },
  },
  plugins: [],
};
