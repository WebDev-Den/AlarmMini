const paths = {
  book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 5 2.2c-1.5 1-2 1.2-2 2.8m0 3h.01",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  forward: "M4 12h16m-7-7 7 7-7 7",
  settings: "M3 6h3m4 0h11M3 17h11m4 0h3M10 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 11a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  signal: "M3 19v-2m6 2v-6m6 6V9m6 10V5",
  cable: "M9 3h6v5H9zM7 8h10v5a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3zM12 16v7",
};

export function GuideIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
