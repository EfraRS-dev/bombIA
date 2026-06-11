# 💣 bombIA

Juego online de palabras para jugar con amigos, inspirado en **BombParty** de [jklm.fun](https://jklm.fun/): una bomba va pasando entre los jugadores con una sílaba en pantalla; en tu turno debes escribir una palabra que **contenga esa sílaba** antes de que la bomba explote. Si te explota, pierdes una vida. El último jugador en pie gana. 🏆

**Características:**

- 🎮 Salas privadas con código de 4 letras, hasta **10 jugadores** simultáneos.
- 📖 Diccionario de **español** incluido (~636.000 palabras).
- 🌍 **Diccionarios personalizados**: sube tu propio `.txt` para añadir palabras o jugar en cualquier idioma.
- ⚡ Tiempo real con Socket.IO: ves lo que escriben los demás mientras juegan.
- ✨ Letras bonus: completa el alfabeto con tus palabras y gana una vida extra.
- 💬 **Chat** en la sala, con avisos de quién entra, sale o gana.
- 🔊 **Efectos de sonido** (palabra válida, explosión, vida, victoria…) con botón para silenciar.
- 💾 **Persistencia**: las salas y diccionarios sobreviven a un reinicio del servidor, y si refrescas la pestaña o se cae la red, recuperas tu sitio automáticamente.

## Requisitos

- [Node.js](https://nodejs.org/) 18 o superior.

## Instalación y arranque

```bash
git clone <url-de-este-repositorio>
cd bombIA
pnpm install
pnpm start
```

Abre **http://localhost:3000** en el navegador. ¡Listo!

## Cómo jugar

1. Escribe tu apodo y pulsa **Crear sala**. Arriba verás el código de 4 letras de la sala (haz clic para copiarlo).
2. Tus amigos entran en la misma dirección, escriben su apodo, el código, y pulsan **Unirse**.
3. El primer jugador es el **líder 👑**: puede cambiar los ajustes (vidas, dificultad de las sílabas, duración mínima del turno, diccionario) y pulsar **¡Empezar partida!**
4. En tu turno aparece una sílaba (por ejemplo «BRE»). Escribe una palabra que la contenga (`hombre`, `brecha`...) y pulsa Enter:
   - La palabra debe existir en el diccionario y **no haberse usado ya** en la partida.
   - El tiempo de la bomba es **oculto y aleatorio** (entre 10 y 30 segundos) y sigue corriendo al pasar de mano. Si te explota, pierdes una vida. 💥
   - Cada letra que uses se acumula: si completas el alfabeto, ganas una vida extra. ✨
5. Gana el último jugador con vidas. Para volver a jugar, el líder pulsa empezar de nuevo.

Si entras en una sala con partida en curso, quedas de espectador hasta la siguiente.

**Chat y sonidos:** debajo de la arena hay un chat para hablar con la sala (también muestra avisos de quién entra, sale o gana). El botón 🔊 de la esquina superior derecha activa o silencia los efectos de sonido (la preferencia se recuerda en tu navegador).

**Reconexión:** si refrescas la pestaña o pierdes la conexión un momento, vuelves a entrar a tu sala automáticamente y conservas tu sitio. Si el servidor se reinicia, las salas (con sus ajustes, diccionario y chat) se recuperan del disco.

## Diccionarios personalizados 🌍

El líder de la sala puede subir un diccionario propio desde el panel de ajustes:

- **Formato**: archivo `.txt` con **una palabra por línea** (máx. 30 MB). Se aceptan letras de cualquier idioma, guiones y apóstrofes; las palabras de 2 a 30 caracteres. Los acentos se normalizan (vale escribir `balon` o `balón`); la ñ se conserva como letra propia.
- **Dos modos**:
  - **Fusionar con el español**: tus palabras se añaden al diccionario base. Ideal para jerga, regionalismos o palabras que falten.
  - **Usar solo este archivo**: tu archivo sustituye al diccionario. Así puedes jugar en inglés, francés, catalán o el idioma que quieras (mínimo 50 palabras para poder generar sílabas).
- Las sílabas, su dificultad y el alfabeto de letras bonus se recalculan automáticamente para el diccionario activo.
- **Restaurar español** vuelve al diccionario de fábrica.

¿De dónde saco listas de palabras? Busca "word list txt" del idioma que quieras; por ejemplo los diccionarios de [wooorm/dictionaries](https://github.com/wooorm/dictionaries) o cualquier lista de una palabra por línea.

## Jugar con amigos fuera de tu red

El servidor escucha en el puerto 3000 (configurable con la variable `PORT`). Opciones:

- **Misma red (LAN)**: tus amigos entran con tu IP local, p. ej. `http://192.168.1.50:3000`.
- **Por internet sin abrir puertos**: usa un túnel, por ejemplo:
  ```bash
  # con cloudflared (gratuito, sin cuenta)
  cloudflared tunnel --url http://localhost:3000
  # o con ngrok
  ngrok http 3000
  ```
  Comparte la URL que te da el túnel.
- **Desplegado**: cualquier servicio que ejecute Node.js (Railway, Render, Fly.io, un VPS...) con `pnpm install && pnpm start`.

## Pruebas

Con el servidor levantado en otra terminal (`pnpm start`):

```bash
node test/e2e.js              # salas, límite de 10, diccionarios, chat, reconexión y una partida completa
pnpm run test:dictionary      # estadísticas del diccionario y sílabas de ejemplo

# Persistencia (en dos fases, reiniciando el servidor entre medias):
node test/persistence.js setup   # crea una sala con diccionario propio
#   -> reinicia el servidor (Ctrl+C y pnpm start de nuevo)
node test/persistence.js verify  # comprueba que la sala, el diccionario y el chat sobrevivieron
```

La prueba e2e tarda ~1–2 minutos porque espera explosiones reales de la bomba.

## Estructura

```
server/
  index.js        Express + Socket.IO, chat, reconexión y subida de diccionarios
  roomManager.js  Salas, códigos, líder, límite de 10 jugadores y persistencia en disco
  game.js         Lógica de la partida (bomba, turnos, vidas, letras bonus)
  dictionary.js   Diccionarios, normalización e índice de sílabas
public/           Interfaz web (HTML/CSS/JS sin frameworks)
  js/sounds.js    Efectos de sonido generados con la Web Audio API
data/rooms.json   Estado guardado de las salas (se crea solo; ignorado por git)
test/             Pruebas automatizadas (e2e.js, persistence.js)
```
