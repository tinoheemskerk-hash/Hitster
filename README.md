# Hitster Bingo

Starten (Node 18+, geen installatie nodig):

    node build-songs.js     # eenmalig: maakt songs.json uit songlijst.md
    node server.js          # start op http://127.0.0.1:3000
    node test.js            # automatische test van het spelverloop

Centraal scherm: open http://127.0.0.1:3000 (tv of tablet). Teams: http://<adres>/play.html op hun telefoon (code van het scherm invullen).

Spotify: maak een app op developer.spotify.com/dashboard, zet als Redirect URI
`http://127.0.0.1:3000/host.html`, voeg je account toe onder Users, plak het Client ID in het scherm.
De host heeft Spotify Premium nodig. Zonder Spotify: knop "Zonder muziek testen".
Spatiebalk = hoofdactie, S = toon nummer (spiekbriefje).

## Online zetten (Render)
1. Zet de map in een GitHub-repository.
2. Render > New > Web Service > kies de repository (render.yaml wordt herkend, plan Free).
3. Je krijgt een adres als https://hitster-bingo.onrender.com
4. Spotify dashboard: Redirect URI = https://JOUW-ADRES/host.html
Let op: gratis Render slaapt na ~15 min zonder bezoek (eerste keer laden duurt ~1 min) en onthoudt lopende spellen niet na een herstart.
