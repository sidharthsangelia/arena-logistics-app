/**
 * app/(arena)/arena-dashboard/template.tsx
 *
 * A template, unlike a layout, mounts afresh on every navigation, which is what
 * lets a page ease in as it opens. New look only; nothing moves for people who
 * prefer reduced motion. The animation leaves no transform behind, so sticky
 * headers and rails inside the page keep working.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="motion-safe:v2:animate-page-in">{children}</div>;
}
