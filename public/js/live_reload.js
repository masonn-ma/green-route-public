(() => {
    if (!window.EventSource) {
        return;
    }

    const source = new EventSource('/__live_reload');

    source.addEventListener('reload', () => {
        window.location.reload();
    });
})();
