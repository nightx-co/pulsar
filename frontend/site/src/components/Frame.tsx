"use client"

import type { ReactNode } from 'react';

interface FrameProps {
  children: ReactNode;
  title?: string;
  caption?: string;
}

export function Frame({ children, title, caption }: FrameProps) {
  return (
    <figure className="my-6">
      <div className="overflow-hidden rounded-xl border border-fd-border bg-fd-card shadow-sm">
        {/* macOS Window Title Bar */}
        <div className="flex items-center justify-between border-b border-fd-border bg-fd-muted/50 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="size-3 rounded-full bg-[#ff5f56]" />
            <span className="size-3 rounded-full bg-[#ffbd2e]" />
            <span className="size-3 rounded-full bg-[#27c93f]" />
          </div>
          {title && (
            <span className="text-xs font-medium text-fd-muted-foreground">
              {title}
            </span>
          )}
          {/* Spacer to keep the title centered */}
          <div className="w-11" />
        </div>

        {/* Content Area */}
        <div className="bg-fd-background p-4 [&_img]:my-0">
          {children}
        </div>
      </div>

      {caption && (
        <figcaption className="mt-2.5 text-center text-sm text-fd-muted-foreground">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
