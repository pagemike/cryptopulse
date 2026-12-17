# CryptoPulse – Krypto-Daytrading-Scanner für das iPhone

Web-App (PWA): läuft in Safari und lässt sich wie eine App auf den Home-Bildschirm legen.
Kein Mac, kein Xcode, kein Apple-Developer-Konto nötig.

## Was die App macht

| Bereich | Funktion |
|---|---|
| **Radar** | Scannt die Watchlist (Standard: BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX, DOT, LTC gegen EUR) und bewertet jedes Paar mit einem Score von −100 bis +100. |
| **Analyse** | Chart mit EMA21/50, RSI, Einstieg, Stop-Loss (1,5 × ATR) und Kursziel (3 × ATR), Positionsgröße, Begründung jedes Score-Punkts und ein Backtest derselben Regeln. |
| **Depot** | Paper-Trading (Simulation) mit Stop/Ziel-Überwachung, Zeit-Stop nach 48 Kerzen und optionalem Autopilot (max. 3 Positionen). Optional: Bitpanda-Bestände (nur lesend). |
| **Setup** | Zeitrahmen, Watchlist, Kosten, Kapital, Risiko je Trade, Scan-Intervall, Bitpanda-Schlüssel. |

### Die Signal-Logik („Expertenwissen“)
Konfluenz-Modell, nur Long-Signale (Spot), berechnet ausschließlich auf **abgeschlossenen** Kerzen (kein Repainting):

1. Trend: Kurs vs. EMA200, EMA21 vs. EMA50, frisches Golden-Cross EMA9/21
2. Höherer Zeitrahmen (z. B. 4h bei 1h-Chart) als Trendfilter, ohne Vorausschau
3. Momentum: MACD-Histogramm (Drehung/Beschleunigung)
4. RSI: gesunde Stärke, Überkauft-Warnung, Pullback-Chance am unteren Bollinger-Band im Aufwärtstrend
5. Volumen-Ausbruch (z-Score)
6. Trendstärke (ADX), Seitwärts-Warnung
7. Ausbruch aus einem Bollinger-Squeeze
8. **Kostenfilter:** Ein Kauf-Setup entsteht nur, wenn das Chance-Risiko-Verhältnis **nach Hin- und Rückkosten** mindestens 1,2 : 1 beträgt.

Schwellen: ≥ 50 = KAUF-SETUP · 25–49 = BEOBACHTEN · ≤ −25 = MEIDEN.

## Installation auf dem iPhone

Die Dateien müssen über **HTTPS** erreichbar sein (direktes Öffnen aus der Dateien-App funktioniert nicht zuverlässig). Einfachster Weg:

1. Kostenloses GitHub-Konto → neues Repository (z. B. `cryptopulse`) → alle Dateien dieses Ordners hochladen.
2. Repository → *Settings* → *Pages* → Branch `main`, Ordner `/root` → *Save*.
3. Nach ca. 1 Minute ist die App unter `https://<name>.github.io/cryptopulse/` erreichbar.
4. Adresse in **Safari** auf dem iPhone öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**.

Alternativ: Netlify Drop (Ordner per Drag & Drop hochladen).

## Marktdaten

- Primär: öffentliche Binance-Marktdaten (EUR-Paare), Fallback: Coinbase Exchange (nicht für 4h).
- Sind beide nicht erreichbar, schaltet die App sichtbar auf **DEMO-Daten** (gelber Punkt oben rechts). Demo-Signale sind bedeutungslos.
- Paare, die es nicht gegen EUR gibt, werden mit Fehlermeldung angezeigt.

## Bitpanda-API (optional)

- Bitpanda → Einstellungen → API → neuen Schlüssel erstellen. **Empfehlung: nur Scope `balance` (Lesen)**, Ablaufdatum setzen.
- In der App: Setup → „Bitpanda-API“ aktivieren → Schlüssel eintragen → „Verbindung testen“.
- Die App liest `GET /portfolio/holdings` von `https://api.public.bitpanda.com` (Header `x-api-key`).
- Die App **sendet keine Orders**. Kauf/Verkauf erfolgt nach eigener Prüfung in der Bitpanda-App.
- Der Schlüssel wird nur im lokalen Speicher des Browsers auf dem Gerät abgelegt (nicht verschlüsselt). Deshalb keinen Schlüssel mit `trading-write`-Scope verwenden.

**Falls „Verbindung fehlgeschlagen … CORS“ erscheint:** Bitpanda erlaubt dann keine Direktaufrufe aus dem Browser. Lösung: `bitpanda-proxy-worker.js` als kostenlosen Cloudflare Worker anlegen, `ALLOWED_ORIGIN` auf die eigene App-Adresse setzen und die Worker-URL in der App unter „API-Basis / Proxy-URL“ eintragen.

## Kosten – wichtig für Daytrading

Kosten je Ausführung (Spread + Gebühr) entscheiden über Daytrading. Bei 1,5 % je Ausführung (3 % hin und zurück) erzeugt der Kostenfilter auf kurzen Zeitrahmen praktisch keine Kauf-Setups. Das ist beabsichtigt: Die erwartbare Bewegung reicht dann nicht, um die Kosten zu decken. Den tatsächlichen Spread vor dem Kauf in der Bitpanda-App ablesen und im Setup eintragen.

## Grenzen (bitte lesen)

- iOS pausiert Web-Apps im Hintergrund: Auto-Scan und Autopilot laufen nur, solange die App geöffnet ist. Push-Benachrichtigungen bräuchten einen eigenen Server.
- Backtests über ca. 1.000 Kerzen sind statistisch wenig aussagekräftig und keine Prognose.
- Keine Anlageberatung. Kryptowerte sind hoch volatil, Totalverlust ist möglich.
