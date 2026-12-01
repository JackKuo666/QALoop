/**
 * Demo account switcher.
 * Shows a sidebar button only when the signed-in user is one of the two demo accounts
 * (admin / jack), so the walkthrough can move between the manager and annotator views
 * without retyping credentials.
 */
(function () {
    var DEMO_PASSWORD = '123456';
    var TARGETS = {
        admin: { username: 'jack', key: 'auth.demoSwitchToJack', fallback: 'Switch to jack (annotator)' },
        jack: { username: 'admin', key: 'auth.demoSwitchToAdmin', fallback: 'Switch to admin' }
    };

    function sha256(message) {
        return CryptoJS.SHA256(message).toString();
    }

    function translate(key, fallback) {
        if (window.i18next && window.i18next.isInitialized) {
            var text = window.i18next.t(key);
            if (text && text !== key) return text;
        }
        return fallback;
    }

    async function switchTo(username) {
        var passwordHash = sha256(DEMO_PASSWORD);
        var timestamp = Math.floor(Date.now() / 1000);
        var data = await apiPost('/users/login', {
            username: username,
            password: sha256(passwordHash + ':' + timestamp),
            timestamp: timestamp
        }, { requireAuth: false });
        saveToken(data.access_token);
        window.location.href = data.user.is_superuser ? '/manager' : '/user';
    }

    function waitForI18n(callback) {
        var tries = 0;
        (function check() {
            if ((window.i18next && window.i18next.isInitialized) || tries++ > 50) {
                callback();
                return;
            }
            setTimeout(check, 100);
        })();
    }

    async function init() {
        var footer = document.querySelector('.sidebar-footer');
        var logout = document.getElementById('logoutBtn');
        if (!footer || !logout || typeof apiGet !== 'function' || typeof CryptoJS === 'undefined') return;

        var me;
        try {
            me = await apiGet('/users/me');
        } catch (e) {
            return;
        }
        var target = me && TARGETS[me.username];
        if (!target || document.getElementById('demoSwitchBtn')) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'demoSwitchBtn';
        btn.className = 'btn-language-switch';
        btn.style.marginBottom = '8px';
        btn.setAttribute('data-i18n', target.key);
        btn.textContent = translate(target.key, target.fallback);
        btn.addEventListener('click', async function () {
            btn.disabled = true;
            try {
                await switchTo(target.username);
            } catch (e) {
                btn.disabled = false;
                alert(translate('auth.demoSwitchFailed', 'Could not switch account. Please sign in again.'));
            }
        });
        footer.insertBefore(btn, logout);
    }

    window.addEventListener('load', function () {
        waitForI18n(init);
    });
})();
