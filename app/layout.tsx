import { DM_Sans, DM_Serif_Display } from 'next/font/google';
import ElectionBanner from './components/ElectionBanner';
import { THEME_SCRIPT } from '../lib/theme';
import './globals.css';

// Body font; the fallback stack lives in globals.css.
const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans', display: 'swap' });

// Display font, used through Tailwind's font-display utility.
const dmSerifDisplay = DM_Serif_Display({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-dm-serif-display',
  display: 'swap',
});

export const metadata = {
  title: 'Civic Radar',
  description: 'Follow local government meetings and documents for the towns and topics you care about.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: THEME_SCRIPT sets data-theme before React loads.
    <html lang="en" className={`${dmSans.variable} ${dmSerifDisplay.variable}`} suppressHydrationWarning>
      <head>
        {/* Dark mode: pick the theme before the page paints, so it never flashes. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {/* Election Day reminder across the top of every page; shows only around Election Day. */}
        <ElectionBanner />
        {children}
      </body>
    </html>
  );
}
