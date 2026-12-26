// Read-only access to page-owned metadata. No request or storage bridge.
document.addEventListener("yt-sort:context", (event) => {
  const node = event.target;
  if (!(node instanceof HTMLSpanElement) || !node.hidden || node.parentElement !== document.documentElement) return;
  const data = window.ytcfg?.data_;
  const rows = node.hasAttribute("data-rows")
    ? Array.from(document.querySelectorAll("ytd-playlist-video-renderer"), (el) =>
        el.data?.setVideoId || el.__data?.playlistVideoRenderer?.setVideoId || null)
    : undefined;
  node.textContent = JSON.stringify({
    context: data?.INNERTUBE_CONTEXT,
    key: data?.INNERTUBE_API_KEY,
    account: data?.SESSION_INDEX,
    rows,
  });
});
