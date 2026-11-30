# Amigo Invisible

Web para organizar un amigo invisible: crear o unirse a una partida con código, poner restricciones,
sortear y chatear de forma anónima con tu amigo invisible.

## Arrancar

```bash
npm start        # http://localhost:3000
npm run dev      # se reinicia al cambiar server.js
```

No tiene dependencias: solo Node 18 o superior. Las partidas se guardan en `data/partidas.json`
(se crea solo y está en `.gitignore`). Variables opcionales: `PORT` y `DATA_FILE`.

## Cómo funciona

1. **Inicio**: botones *Crear un amigo invisible* y *Unirse a un amigo invisible*. Ambos piden nombre y apellido.
2. **Sala de espera**: código de 6 caracteres y enlace para invitar. La lista de participantes se actualiza en tiempo real.
3. **Restricciones** (solo quien organiza): para cada persona, a quién no le puede tocar. Opción de aplicarlo en los dos sentidos.
4. **Iniciar partida**: solo quien organiza, mínimo 3 personas. Si las restricciones hacen imposible el reparto, lo avisa.
5. **Chat**: dos conversaciones por persona:
   - *Para {nombre}*: escribes a quien te ha tocado; ve tus mensajes como "Tu amigo invisible".
   - *Tu amigo invisible*: te escribe quien te regala a ti, sin saber quién es; puedes contestarle.

El servidor nunca envía a nadie la identidad de quien le regala, ni las conversaciones de los demás.
La sesión de cada jugador se guarda en el navegador (localStorage), así que al volver a la web aparece en *Tus partidas*.

## Estructura

- `server.js` — API, sorteo, tiempo real (Server-Sent Events) y archivos estáticos.
- `public/` — `index.html`, `styles.css`, `app.js`, `icon.svg`.
