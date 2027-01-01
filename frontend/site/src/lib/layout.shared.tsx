import type { BaseLayoutProps, LinkItemType } from 'fumadocs-ui/layouts/shared';
import { appName, gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
    return {
        nav: {
            title: appName,
        },
        githubUrl: `https://github.com/nightx-co/pulsar`,
        links: [
            {
                text: 'GitHub',
                url: 'https://github.com/nightx-co/pulsar',
                external: true,
            },
            {
                text: 'Blogs',
                url: '/blogs',
                // active: 'nested-url',
                external: true,
            },
        ],
        
    }
}