import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { spaceDestinations } from "./space-navigation";

export function SpaceSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const resultsRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = spaceDestinations.filter(item => `${item.title} ${item.description} ${item.group}`.toLowerCase().includes(query.toLowerCase().trim()));
  function changeOpen(next: boolean) { setOpen(next); if (!next) setQuery(""); }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.isComposing) {
        event.preventDefault(); setOpen(value => !value); setQuery("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><button type="button" className="space-search-trigger" aria-label="Search your spaces" aria-keyshortcuts="Meta+K Control+K"><Search size={16} aria-hidden="true" /><span>Find</span><kbd>⌘ K</kbd></button></DialogTrigger>
    <DialogContent className="space-command" onOpenAutoFocus={event => { event.preventDefault(); inputRef.current?.focus(); }}>
      <DialogTitle>Where would you like to go?</DialogTitle>
      <DialogDescription>Search your spaces. Use arrow keys to move and Enter to open.</DialogDescription>
      <label className="space-search-input"><Search size={18} /><input ref={inputRef} value={query} onChange={event => setQuery(event.target.value)} placeholder="Search spending, notes, fasting…" aria-label="Search destinations" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "ArrowDown") { event.preventDefault(); resultsRef.current?.querySelector<HTMLAnchorElement>("a")?.focus(); }
        if (event.key === "Enter") { event.preventDefault(); resultsRef.current?.querySelector<HTMLAnchorElement>("a")?.click(); }
      }} /></label>
      <div ref={resultsRef} className="space-search-results" onKeyDown={event => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const links = Array.from(resultsRef.current?.querySelectorAll<HTMLAnchorElement>("a") ?? []);
        const index = links.indexOf(document.activeElement as HTMLAnchorElement);
        const next = index + (event.key === "ArrowDown" ? 1 : -1);
        if (next < 0) inputRef.current?.focus(); else links[Math.min(next, links.length - 1)]?.focus();
      }}>
        {results.map(item => <Link key={item.id} to="/$module" params={{ module: item.id }} onClick={() => changeOpen(false)} className="space-search-result"><item.icon size={20} /><span><strong>{item.title}</strong><small>{item.description}</small></span><ArrowUpRight size={16} /></Link>)}
        {!results.length && <p className="space-search-empty" role="status">No spaces found. Try a different search.</p>}
      </div>
    </DialogContent>
  </Dialog>;
}
