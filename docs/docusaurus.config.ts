import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'Agam Space',
  tagline: 'End-to-end encrypted file storage',
  favicon: 'img/favicon.ico',

  url:
    process.env.NODE_ENV === 'production'
      ? 'https://agam-space.github.io'
      : 'http://localhost:3002',
  baseUrl: process.env.NODE_ENV === 'production' ? '/agam-space/' : '/',

  organizationName: 'agam-space',
  projectName: 'agam-space',

  onBrokenLinks: 'throw',

  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },

  themes: ['@docusaurus/theme-mermaid'],

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/agam-space/agam-space/tree/main/docs/',
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: 'img/hero.png',
    metadata: [
      { name: 'keywords', content: 'encryption, file storage, zero-knowledge, e2ee, self-hosted' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    navbar: {
      title: 'Agam Space',
      // logo: {
      //   alt: 'Agam Space Logo',
      //   src: 'img/logo.svg',
      // },
      items: [
        {
          href: 'https://github.com/agam-space/agam-space',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [],
      copyright: `Copyright © ${new Date().getFullYear()} Agam Space. Built with Docusaurus.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
