// Home page: kill-shot banner carousel.
// Carousel Auto-rotation with Manual Controls
let currentSlide = 0;
const slides = document.querySelectorAll('.carousel-slide');
const totalSlides = slides.length;
let autoRotateTimer;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Slides scroll sideways: the new slide comes in from one side while the old one leaves the other.
function showSlide(n, dir) {
    const out = slides[currentSlide];
    const inc = slides[n];
    if (out === inc) return;
    inc.style.transition = 'none';
    inc.style.transform = 'translateX(' + (dir * 100) + '%)';
    void inc.offsetWidth;
    inc.style.transition = '';
    inc.style.transform = '';
    inc.classList.add('active');
    out.style.transform = 'translateX(' + (-dir * 100) + '%)';
    out.classList.remove('active');
}

function nextSlide() {
    const n = (currentSlide + 1) % totalSlides;
    showSlide(n, 1);
    currentSlide = n;
    resetAutoRotate();
}

function prevSlide() {
    const n = (currentSlide - 1 + totalSlides) % totalSlides;
    showSlide(n, -1);
    currentSlide = n;
    resetAutoRotate();
}

function resetAutoRotate() {
    clearInterval(autoRotateTimer);
    autoRotateTimer = setInterval(nextSlide, 30000);
}

// Auto-rotate every 30 seconds
autoRotateTimer = setInterval(nextSlide, 30000);

// Progression card: Mythic kills this tier (current raid + side raids).
// Counts from data/progression.js first, then checks Raider.IO live and keeps whichever is higher.
(function () {
    const el = document.getElementById('home-prog');
    const D = window.HKC_PROGRESSION;
    if (!el || !D || !D.current) return;
    const raids = [D.current].concat(D.current.sideRaids || []);
    const killed = {};
    raids.forEach(r => { killed[r.rio] = r.bosses.filter(b => b.mythic && b.mythic.killed).length; });
    const total = raids.reduce((n, r) => n + r.bosses.length, 0);
    const show = () => { el.textContent = Object.values(killed).reduce((a, b) => a + b, 0) + '/' + total; };
    show();
    fetch('https://raider.io/api/v1/guilds/profile?region=us&realm=sargeras&name=' + encodeURIComponent('Hello Kitty Club') + '&fields=raid_progression')
        .then(r => r.ok ? r.json() : null)
        .then(j => {
            if (!j || !j.raid_progression) return;
            raids.forEach(r => {
                const p = j.raid_progression[r.rio];
                if (p && p.mythic_bosses_killed > killed[r.rio]) killed[r.rio] = Math.min(p.mythic_bosses_killed, r.bosses.length);
            });
            show();
        })
        .catch(() => {});
})();
