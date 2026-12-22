const target = new URLSearchParams(location.search).get('url');
const retry = () => { if (target && /^https:/i.test(target)) location.href = target; };
document.getElementById('retry').addEventListener('click', retry);
window.addEventListener('online', retry);
setInterval(() => { if (navigator.onLine) retry(); }, 15000);
