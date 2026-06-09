// overlay-toggle.js

function initializeOverlayToggle() {
    document.querySelectorAll('.toggle-btn').forEach(button => {
        button.addEventListener('click', function () {
            const overlayId = this.getAttribute('data-overlay');

            // Hide all overlays
            document.querySelectorAll('.overlay').forEach(overlay => {
                overlay.classList.add('hidden', 'opacity-0');
                overlay.classList.remove('block', 'opacity-100', 'inset-0', 'w-full', 'h-screen', 'rounded-none', 'p-0', 'bg-blue-400/30', 'pointer-events-none');
            });

            // Reset button styles
            document.querySelectorAll('.toggle-btn').forEach(btn => {
                btn.classList.remove('bg-white/40', 'border-white/50');
                btn.classList.add('bg-white/20', 'border-white/30');
            });

            // Show selected overlay and activate button
            const targetOverlay = document.getElementById(overlayId);
            if (targetOverlay) {
                targetOverlay.classList.remove('hidden');
                targetOverlay.classList.add('block', 'opacity-100');

                // Make blue overlay full-screen
                if (overlayId === 'blue-overlay') {
                    targetOverlay.classList.add('fixed', 'inset-0', 'w-full', 'h-screen', 'bg-blue-400/30', 'pointer-events-none');
                }
            }

            this.classList.remove('bg-white/20', 'border-white/30');
            this.classList.add('bg-white/40', 'border-white/50');
        });
    });
}

// Wait for DOM to be ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeOverlayToggle);
} else {
    initializeOverlayToggle();
}
