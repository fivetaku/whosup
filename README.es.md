[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [中文](README.zh.md) | Español

# whosup

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" alt="whosup" width="360">
  </picture>
</p>

> **Deja de abandonar tus sesiones de agentes.** whosup reúne todos tus desks de herdr en un solo tablero y te muestra qué sesión te necesita ahora.

Trabajas con seis, diez, quince agentes de código en panes de [herdr](https://herdr.dev). Unos están trabajando, otros terminaron hace una hora y uno está parado en un aviso de permisos que nunca viste. whosup reúne cada sesión de cada desk en ejecución en una sola página del navegador: qué necesita tu respuesta, qué acaba de terminar, qué sigue en marcha y qué se ha quedado en silencio. Haz clic en una sesión y herdr salta a ella. whosup llama *sesión* a cada pane de herdr y *desk* a cada sesión de herdr (o espacio de la app Herdr).

<p align="center">
  <img src="assets/hero.png" alt="whosup — antes: sesiones de terminal dispersas y olvidadas; con whosup: un tablero y la siguiente sesión marcada" width="900">
</p>

[Inicio rápido](#inicio-rápido) • [¿Por qué whosup?](#por-qué-whosup) • [Qué ves](#qué-ves) • [Cómo funciona](#cómo-funciona) • [Funcionalidades](#funcionalidades) • [Ajustes](#ajustes) • [Configuración por entorno](#configuración-por-entorno) • [Requisitos](#requisitos)

---

## Inicio rápido

### 1. Ejecuta una línea

Uses lo que uses hoy, empieza aquí. Pega esta línea en una terminal y pulsa Enter (macOS y Linux):

```bash
curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | sh
```

El instalador mira este ordenador y toma uno de tres caminos:

| Qué tiene este ordenador | Qué hace el instalador |
|---|---|
| herdr 0.9.0 o superior | Instala whosup como plugin de herdr. El tablero arranca cada vez que arranca herdr. |
| Sin herdr, pero con herdr-core: la app de escritorio Herdr, u otra app de escritorio que ejecuta su propio herdr-core (como la app de escritorio Ovis) | Instala whosup solo, sin herdr (la [instalación independiente](#instalación-independiente)). El tablero arranca ya y cada vez que inicias sesión. |
| Ninguno de los dos, ni la app Herdr ni la app Ovis | Pregunta dónde quieres usar tus sesiones, instala primero eso (sin permisos de administrador) y después instala whosup para ello. |

**Cuando todavía no hay nada donde ejecutar sesiones**, el instalador hace hasta dos preguntas, por número: *Desktop app* o *Terminal* y, si es una app, *Herdr* u *Ovis*. La línea bajo *Desktop app* ya nombra las apps que este ordenador puede instalar (Herdr u Ovis, o la única que puede), así que se ven desde la primera pregunta. Enter toma la opción marcada con `*`: Desktop app y después Herdr. Luego instala lo que elegiste y whosup con ello:

| Lo que eliges | Qué se instala | Dónde se puede instalar |
|---|---|---|
| Desktop app → Herdr (Enter, Enter) | La app Herdr, con su propio instalador, y después whosup solo ([instalación independiente](#instalación-independiente)) | macOS con Apple silicon; Linux en x86_64 o arm64 |
| Desktop app → Ovis | La app Ovis desde los archivos de su versión publicada (unos 175 MB), comprobada con la suma de verificación de esa versión y, en macOS, con su firma, y después whosup solo. En macOS va a `~/Applications` | macOS 13 o superior (Apple silicon o Intel); Linux en x86_64 o arm64, solo donde ya están las bibliotecas de escritorio de la app y FUSE |
| Terminal | herdr, en `~/.local/bin`, y después whosup como plugin de herdr | macOS y Linux |

Una opción que este ordenador no puede instalar no se ofrece (una línea dice por qué), y una pregunta a la que le queda una sola opción no se hace: donde no se puede instalar la app Herdr, la app es Ovis, y donde no se puede ninguna de las dos, se instala herdr. Para elegir sin que te pregunten, pon `WHOSUP_ENV=herdr-app`, `ovis-app` o `herdr` delante de `sh` (ver [Opciones del instalador](#opciones-del-instalador)). Si lo que elegiste no se puede instalar, el instalador dice qué falló y dónde conseguirlo tú mismo, y no instala nada de whosup. Cuando ya hay algo en este ordenador no se pregunta nada de esto: las dos primeras filas valen como antes.

Necesita Node 22.13 o superior. Un Node más antiguo que esté antes en tu PATH no estorba: el instalador recorre el PATH y los sitios de instalación habituales (Homebrew, nvm, fnm) y usa el primer Node que sea lo bastante nuevo. Si no hay ninguno, puede descargar un Node solo para whosup (la versión oficial Node 24 LTS de nodejs.org, en una versión fija) en `~/.local/share/whosup/node`, sin tocar el Node de tu sistema. En una terminal pregunta una vez («¿Descargar el Node propio de whosup vX en <carpeta>? (El Node de tu sistema se queda como está.)»; Enter = sí); sin terminal (un agente, un script) solo lo hace con `WHOSUP_INSTALL_NODE=1`. La descarga se comprueba con el `SHASUMS256.txt` de esa versión: si no coincide o la descarga falla, toda la instalación se detiene y no queda nada de lo descargado. Si lo rechazas, con `WHOSUP_INSTALL_NODE=0`, o si no es posible en esta máquina (un Linux con musl, por ejemplo), no se instala nada y una línea dice qué hacer, como antes. Si ya hay un Node válido, no se descarga nada. Lo que imprimen otros instaladores (el de herdr, el de una app) se pliega en una línea si terminan bien y se muestra entero si fallan. Al final imprime un resumen: qué camino tomó, la dirección del tablero y qué hacer después, dicho una sola vez. El tablero arranca en `http://127.0.0.1:4790`, o en el siguiente puerto libre si el 4790 está ocupado. Por SSH, o con `OPEN_BROWSER=0`, no se abre ningún navegador: abre tú esa dirección.

Si lo ejecutas desde una terminal, la instalación pregunta solo por lo que en este ordenador tiene más de una opción, por ejemplo dónde se abren las sesiones o qué comando ejecuta una sesión nueva. Cada pregunta dice en una línea qué decide. Enter mantiene el valor marcado con `*` (el detectado automáticamente). Un número fija el tuyo. Si respondes todas las preguntas (Enter cuenta como respuesta), el tablero no vuelve a hacerlas. Si las preguntas se cortan antes (sin respuesta a tiempo, Ctrl-C), el tablero pregunta una vez, la primera vez que lo abres (first-run setup).

### 2. Lo que pasa después depende de lo que uses

**Usas herdr.** whosup se instala como plugin de herdr.

- herdr está en marcha: el tablero arranca en cuanto termina la instalación y se abre en tu navegador.
- herdr no está en marcha: el resumen te dice qué escribir: `herdr`. El tablero arranca con él. Si la carpeta donde está herdr no está en tu PATH, el resumen escribe el comando con su ruta completa, así que funciona tal como lo escribes.
- También puedes saltarte la línea e instalar el plugin tú mismo. Hace lo mismo:

  ```bash
  herdr plugin install fivetaku/whosup --yes
  ```

A partir de ahí el tablero arranca cada vez que arranca herdr. Para arrancarlo a mano, ejecuta esto en una terminal dentro de herdr (desde una terminal fuera de herdr, añade `--session <nombre del desk>` justo después de `herdr`):

```bash
herdr plugin action invoke fivetaku.whosup.start
```

**Usas solo la app de escritorio Herdr o la app de escritorio Ovis (sin herdr).** whosup se instala solo; no se instala nada más.

- El tablero arranca enseguida, tu navegador lo abre y vuelve a arrancar cada vez que inicias sesión.
- No se pregunta por la app de terminal: no hay ningún desk de herdr cuya ventana de terminal traer al frente.
- *Herdr app sessions open in* solo se pregunta cuando está el núcleo propio de la app Herdr.
- Las sesiones de una app que ejecuta su propio núcleo (como la app de escritorio Ovis) también salen en el tablero. La instalación lo dice en una línea, por ejemplo `Sessions of <app> show on the board too.` Mientras la app está en marcha puedes abrir sesiones nuevas, cerrarlas y volver a abrirlas desde el tablero; al hacer clic en una sesión se muestra en la ventana de la app si la app conoce el enlace `ovis://` (una versión de Ovis con ese enlace, pendiente de publicarse), y si no se abre en una pestaña del navegador, porque desde fuera no se le puede decir a esa app qué sesión mostrar. Ver [Apps que ejecutan su propio núcleo](#apps-que-ejecutan-su-propio-núcleo).
- La app no tiene que estar en marcha. Si ya se usó en este ordenador, el instalador toma igualmente este camino. Arranca la app y sus sesiones salen en el tablero.
- Desde entonces usas el comando `whosup`: `whosup start`, `whosup stop`, `whosup update` y más. Ver [Instalación independiente](#instalación-independiente).

**Todavía no tienes nada.** El instalador pregunta qué quieres usar (ver la tabla de arriba), lo instala y después instala whosup.

- *Desktop app* (la app Herdr, o la app Ovis): whosup se instala solo y el tablero arranca. La app tiene que abrirse una vez para que sus sesiones salgan en el tablero: el instalador la abre por ti donde también abre el navegador, y si no, el resumen te dice que la abras. Pasa las primeras pantallas de la app y después abre una sesión nueva desde el tablero.
- *Terminal* (herdr): whosup se instala como plugin de herdr. El resumen te dice que arranques herdr; el tablero arranca con él. Si `~/.local/bin` no está en tu PATH, el resumen escribe ese comando con su ruta completa, así que funciona tal cual en esta terminal, e imprime la línea que añade la carpeta a tu PATH para las terminales que abras desde entonces.
- whosup no borra una app que instaló por ti. `whosup uninstall` lo dice en una línea, con el sitio donde está la app.

**Un agente lo instala por ti.** Pide a tu agente que ejecute la misma línea.

- Sin una terminal donde preguntar, no se pregunta nada. El tablero pregunta una vez, la primera vez que lo abres.
- En un ordenador sin nada donde ejecutar sesiones, se instala la opción por defecto sin preguntar: la app Herdr (la app Ovis donde la app Herdr no se puede instalar, herdr donde no se puede ninguna). `WHOSUP_ENV` elige otra.
- El resumen queda en la salida del comando, así que el agente puede decirte la dirección del tablero y el siguiente paso.
- A un script lanzado desde una terminal se le sigue preguntando. Añade `WHOSUP_NO_SETUP=1` para omitir las preguntas: `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_NO_SETUP=1 sh`

Ejecutar la línea otra vez no cambia de camino: una instalación como plugin de herdr se queda como está (el resumen dice cómo actualizarla), y una instalación independiente se actualiza en su sitio.

De camino a tu primera sesión:

- **Permisos de macOS.** Normalmente no aparece ningún diálogo de permisos. Solo restaurar una ventana minimizada y la pantalla dividida necesitan los permisos de Accesibilidad y de Automatización; después de activar uno, reinicia whosup. Ver *Salto* en [Funcionalidades](#funcionalidades).
- **macOS y tus carpetas.** Cuando eliges para una sesión nueva una carpeta dentro de Escritorio, Documentos o Descargas, macOS pregunta si la app puede acceder a esa carpeta. Permítelo, o elige otra carpeta.
- **La pregunta de Claude Code sobre si confías en la carpeta** aparece con el cursor en "No, exit". Baja hasta "Yes, I trust this folder" y pulsa Enter. Esa pantalla es de Claude Code; whosup no puede cambiarla.
- **herdr y la app Herdr te reciben en inglés** la primera vez que arrancan. Esas pantallas de bienvenida son suyas; pulsa Enter para continuar.
- **El texto en coreano con huecos entre las letras** en algunas apps de terminal (la Terminal de macOS, por ejemplo) se debe a cómo la terminal dibuja la fuente. El texto que imprime whosup no lleva espacios de más.

### 3. Abre más sesiones de herdr (desks en whosup) cuando quieras

```bash
herdr --session work      # cualquier nombre, cualquier terminal
```

Cada desk en ejecución aparece solo en el tablero. No hay ninguna lista que mantener.

### En Windows

El instalador de una línea y la instalación independiente no funcionan en Windows. Allí instala el plugin de herdr:

```powershell
herdr plugin install fivetaku/whosup --yes
```

En Windows la instalación no pregunta nada (herdr ejecuta el paso de instalación en una consola no visible) y first-run setup pregunta la primera vez que abres el tablero; las acciones llevan el prefijo `win-` (`win-start`, `win-doctor`, …). Ver [Windows](#windows).

---

## ¿Por qué whosup?

- **Dejas de revisar sesiones a mano.** La banda superior te dice cuántas sesiones necesitan tu respuesta, han fallado, han terminado o siguen en marcha. La línea **next** señala la primera que debes mirar y cita la pregunta que está haciendo.
- **Un clic, la sesión correcta.** Haz clic en una sesión y herdr la enfoca, en cualquier pestaña de cualquier desk. En macOS también puede traer al frente tu aplicación de terminal.
- **Los reinicios no pierden conversaciones.** Tras reiniciar, herdr restaura las sesiones pero no los agentes. Las sesiones vacías tienen un botón **resume** que busca la conversación de Claude Code más reciente de esa carpeta y ejecuta `AGENT_CMD --resume <id>` en la sesión. resume solo lee el historial de conversaciones de Claude Code; con cualquier otro agente la sesión empieza una conversación nueva. Una sesión vacía sin conversación que continuar muestra **start agent** en su lugar.
- **El color significa algo.** Blanco y negro en todas partes, naranja para lo único que debes mirar a continuación, rojo para los fallos. Nada parpadea en bucle.
- **Te avisa aunque mires a otro lado.** El título de la pestaña muestra cuántas sesiones esperan, p. ej. `(3) whosup`, y el favicon enciende su celda naranja. Una sesión que acaba de levantar la mano recibe un breve anillo naranja. El botón de orden de la cabecera alterna entre **by desk** (por desk) y **neglected first** (desatendidos primero), que lleva al frente de cada desk las sesiones que más esperan. Activa **alerts** en la cabecera para recibir una notificación de escritorio; al pulsarla saltas a esa sesión.
- **Nada que espera se pierde.** Una sesión que te necesita sigue en el tablero hasta que la atiendes: pasada la medianoche, tras reiniciar o si herdr no responde un momento. **seen** solo la pospone 30 minutos; si sigue esperando, vuelve. Las sesiones cerradas quedan en la fila **recently closed** durante 7 días y las que guardas con **stash**, hasta que las restauras; desde ahí puedes reanudarlas o restaurarlas. Una sesión guardada que vuelve a trabajar regresa sola. Fija arriba las sesiones que siempre miras.
- **Dice cuando no sabe.** Si whosup no llega a herdr, la cabecera muestra *disconnected · last collect HH:MM*, el título de la pestaña pasa a `(!) whosup` y el favicon se vuelve gris, en lugar de un tablero tranquilo y desactualizado.
- **Claro, oscuro y tu idioma.** El botón de la cabecera cambia el modo (auto / light / dark) y los botones EN / 한 de first-run setup y de **settings** cambian el idioma (English por defecto, 한국어). La interfaz no está en español, así que este README usa los nombres de los botones en inglés. Las paletas siguen las de temas reales de IDE, con un contraste de texto que cumple WCAG AA.

---

## Qué ves

<p align="center">
  <img src="assets/board-light-en.png" alt="tablero de whosup, claro" width="900"><br>
  <img src="assets/board-dark-ko.png" alt="tablero de whosup, oscuro, en coreano" width="900">
</p>

| Área | Significado |
|---|---|
| **Banda de estado** | Contadores de sesiones que necesitan respuesta · fallidos · terminados · en marcha · inactivos · total, además de los eventos de atención de hoy y cuántos se atendieron en menos de 3 minutos. Haz clic en un número para filtrar. |
| **Línea next** | La única sesión que debes mirar primero y por qué: la pregunta pendiente, el fallo o la respuesta que llegó. Cuando ninguna sesión tiene un agente en marcha, muestra en su lugar el siguiente paso (next step): abrir una sesión nueva. |
| **Desks** | Una fila por desk, con sus sesiones en el orden de los panes de herdr. Cabecera de la sesión: etiqueta · rama de git (el nombre del desk si no hay rama) · estado, con un número 1–9 en las nueve primeras sesiones en espera según el orden común (p. ej. `needs input 3`; pulsa 3 para saltar allí) · tiempo de espera (en sesiones en marcha o inactivas, tiempo desde tu última petición) · etiquetas del tipo de fallo (p. ej. usage limit) y *unreachable*. Debajo, una línea de contexto. |
| **Línea de la sesión** | La pregunta que hace el agente (cuadro de permisos, confirmación de confianza en la carpeta, A o B), su última frase o tu última petición, lo que más importe según el estado. |
| **resume** | En sesiones vacías tras un reinicio: retoma la conversación más reciente de esa carpeta. Sin conversación que continuar, el botón dice **start agent** y empieza una nueva. |
| **+ new session** | Elige un desk y una carpeta (al entrar en una carpeta de la lista, queda elegida); whosup abre una pestaña allí, inicia tu agente y la enfoca. |

---

## Cómo funciona

```
herdr sessions (main, side, …)
   └─ pane list + agent list, every 3 s  ──►  whosup collector  ──►  SQLite (node:sqlite)
                                                                       │
browser  ◄──  http://127.0.0.1:4790  ◄──  board server  ◄─────────────┘
   │
   └─ click  ──►  pane.focus over herdr's socket  ──►  the pane
```

Un solo proceso de Node, sin paso de compilación. El hook de arranque de herdr es un comando de una sola vez: cuando herdr arranca, lanza whosup como servidor en segundo plano y termina. Después el servidor sigue funcionando por su cuenta (herdr no lo supervisa ni lo detiene); para pararlo, usa la acción `stop`. El estado de las sesiones proviene de la detección de agentes de herdr (working / blocked / done / idle); el texto de la pregunta se lee de la pantalla de la sesión; la última petición sale del historial de conversaciones de Claude Code (`~/.claude/projects`, o `CLAUDE_PROJECTS_DIR`). Las sesiones con otros agentes no muestran la última petición; cómo se reanudan se explica en la fila resume de la tabla de abajo. El recolector también escucha los eventos de herdr: cuando una sesión cambia de estado se recoge al momento, sin esperar a la siguiente pasada de 3 s, y las pestañas abiertas del tablero se actualizan enseguida. Sin eventos, la pasada de 3 s sigue funcionando.

**Modelo de confianza.** Por defecto, el servidor escucha solo en 127.0.0.1. whosup no tiene inicio de sesión ni permisos por usuario. Rechaza las escrituras del navegador desde otros sitios, pero los programas de este equipo pueden usar la API local para cambiar `AGENT_CMD` o enviar entrada a las sesiones. Mantén privado este acceso privilegiado; no lo expongas mediante un proxy ni un reenvío de puertos. El acceso directo por Tailscale pasa por una red autenticada: la identidad y las reglas de acceso de Tailscale deciden quién puede conectarse, no whosup. Solo los dispositivos de la misma cuenta de Tailscale que el nodo servidor pueden operar el tablero; el resto de dispositivos que lleguen a él observan en solo lectura. Solo lectura no oculta rutas de sesión, peticiones, preguntas, pantallas, chat ni ajustes (`GET /api/settings` incluye `agent_cmd`).

Con `WHOSUP_TAILSCALE=1` el servidor escucha también en la dirección de Tailscale de este equipo: solo para ver, salvo desde tus propios dispositivos. Consulta [Abrir el tablero en tu tailnet](#abrir-el-tablero-en-tu-tailnet).

---

## Funcionalidades

| Funcionalidad | Descripción |
|---|---|
| Detección automática | Todos los desks y sesiones en ejecución, sin configuración |
| Estados de atención | needs input · failed · finished · running · idle · empty |
| Extracción de preguntas | Los cuadros de permisos, las confirmaciones de confianza en la carpeta y las preguntas "¿A o B?" se muestran tal cual |
| Salto | Clic → `pane.focus`, y en macOS la ventana de la terminal que muestra ese desk pasa al frente. La app de terminal se detecta sola; si ninguna ventana muestra el desk, se abre una nueva (Ghostty y Terminal). Permisos de macOS: mientras la app tenga una ventana en pantalla, un clic no necesita ningún permiso y no aparece ningún diálogo del sistema. Cuando la app no tiene ninguna ventana en pantalla (minimizada u oculta), whosup primero vuelve a abrir la app, que tampoco necesita permiso y restaura una ventana minimizada (sin los permisos whosup no puede saber qué ventana está minimizada, así que cuando otra ventana de la misma app está en pantalla, la minimizada se queda donde está). Solo cuando eso no trae ninguna ventana, y para la pantalla dividida, usa whosup los permisos de Accesibilidad y de Automatización (System Events), y macOS puede preguntar entonces. Si falta uno o lo denegaste, el tablero muestra un aviso (distinto de la marca roja *disconnected*): al pulsarlo dice qué no funciona, dónde activarlo (Ajustes del Sistema → Privacidad y seguridad → Accesibilidad, o Automatización → System Events, en la app que arrancó whosup, cuyo nombre aparece en el aviso) y que después hay que reiniciar whosup. Si ya diste los dos permisos, para ti no cambia nada |
| first-run setup | La configuración inicial muestra las opciones detectadas. Puedes volver a abrirla en Ajustes. |
| Dónde se abren las sesiones | Para herdr, elige Terminal o Web. Web necesita un Ovis detectado para ese escritorio. Elige también un terminal por si Ovis deja de responder. Estos destinos son locales. Desde una conexión remota, las tarjetas de herdr se abren dentro del tablero. |
| Sesiones de la app Herdr | Para herdr-core, elige Terminal (`hc attach`) o Aplicación. En Aplicación puedes elegir Herdr u Ovis. La sesión no cambia de núcleo. |
| Sesiones de otras apps | Al elegir Ovis para su propio núcleo, whosup usa el enlace de la aplicación si existe; si no, abre la URL de la sesión en una pestaña. Ovis 0.5.4 para macOS no tenía un controlador `ovis://`. |
| resume | Claude Code: la conversación de la propia sesión o, si no, la más reciente de su carpeta que no esté viva en otra sesión → `AGENT_CMD --resume`. OMO, Codex, Grok y agy: solo la conversación que whosup registró para esa sesión, abierta en la carpeta de esa conversación con el comando `resume_cmd:<agente>` (por ejemplo, los valores por defecto `omo --session {id}` y `codex --no-daemon resume {id}`); no adivina por carpeta. El tablero muestra cuál antes de hacer clic. Otros agentes empiezan de cero |
| new session | Selector de desk y carpeta, ejecuta el comando de tu agente El campo de comando muestra como pista el comando guardado. Déjalo vacío para usarlo o escribe otro solo para este `POST /api/new`. El valor guardado no cambia. |
| Desks (opcional) | Declara desks y sesiones por monitor en `desks.json`; la acción `desks-apply` crea solo lo que falta (puedes repetirla sin efectos extra) |
| Idiomas | English por defecto; 한국어 se elige con los botones EN / 한 de first-run setup y de **settings**, o con `?lang=ko`. La elección se guarda por navegador |
| Tema | auto / light / dark (botón de la cabecera, `?theme=`), paletas basadas en temas de IDE |
| Modo solo lectura | `WHOSUP_READONLY=1` bloquea los clics que abren sesiones en una terminal nativa, una app o una pestaña de terminal web, además de cambios, escritura de ajustes y listas de carpetas. Con **Open in board** activado, un clic en una sesión de herdr o herdr-core permite abrir la ventana experimental para ver pantalla, estado, chat y comandos. Rechaza Live, sugerencias de archivos, entrada, subidas y voz. Solo lectura no oculta contenido; consulta el modelo de confianza |
| seen = posponer | **seen** en una sesión en espera la oculta 30 min; **unsee** la devuelve ya |
| Fijar | Las sesiones fijadas van en una fila sobre todos los desks, en ambos órdenes |
| stash y recently closed | Guarda una sesión inactiva; las cerradas quedan 7 días en **recently closed** y las guardadas, hasta que las restauras; una sesión guardada que vuelve a trabajar regresa sola |
| Siguiente sesión | Primero van las sesiones fallidas, luego las que necesitan respuesta y después las terminadas. En cada grupo va primero la que más tiempo lleva esperando. Al final van los agentes inactivos que ya aceptan otro mensaje, empezando por el que lleva más tiempo inactivo. La inactividad por sí sola no genera alertas. |
| Teclado | `n` (o `ㅜ` con distribución coreana) abre new session · Tab se mueve entre sesiones y Enter o Espacio abre la que tiene el foco · sin ninguna sesión con foco, Enter salta a la sesión next, o guarda/abre si hay un panel abierto · 1–9 saltan a la sesión con ese número · Esc cierra el panel. `n` y 1–9 se ignoran mientras escribes en un campo |
| Re-alertas | Una sesión que sigue esperando vuelve a avisar cada 15 min, hasta 4 veces; la alerta se cierra al atenderla |
| Alertas de macOS (opcional) | El servidor puede enviar notificaciones de macOS aunque la pestaña esté cerrada; desactivado por defecto |
| Pantalla dividida (opcional, macOS) | Al hacer clic en una sesión, el tablero se coloca a la izquierda de la pantalla y la terminal ocupa el resto (`split_pct`). Desactivada por defecto; necesita los permisos de Accesibilidad y de Automatización (ver *Salto*) |
| Estado honesto | Hora de la última recogida en la cabecera; *disconnected* si se detiene; las sesiones de un desk que herdr no confirma se conservan y se marcan *unreachable* |
| settings | En Conexión eliges dónde abrir sesiones de cada motor. Nueva sesión guarda el comando del agente. En Notificaciones ajustas los avisos. Avanzado incluye los tiempos, el shell de Windows y las preferencias de este navegador. |

### Acciones del plugin

| Acción | Qué hace |
|---|---|
| `fivetaku.whosup.start` | Inicia el tablero (también se ejecuta al arrancar herdr y, si herdr está en marcha, justo después de instalar) |
| `fivetaku.whosup.stop` | Lo detiene |
| `fivetaku.whosup.status` | URL (puerto) y PID |
| `fivetaku.whosup.open` | Abre el tablero en el navegador |
| `fivetaku.whosup.desks-apply` | Crea desks/sesiones a partir de `desks.json` |
| `fivetaku.whosup.desks-status` | Sesiones declaradas frente a existentes |
| `fivetaku.whosup.autoconf` | Vuelve a comprobar esta máquina, actualiza los valores detectados y los muestra (ver [De dónde sale cada valor](#de-dónde-sale-cada-valor)) |
| `fivetaku.whosup.win-*` | Las mismas acciones en Windows (`win-start`, `win-stop`, `win-status`, `win-open`, `win-desks-apply`, `win-desks-status`, `win-autoconf`), más `win-doctor` |

---

## Ventana de sesión experimental

**Tres teclas para un teclado programable.** En un tablero con permiso de escritura (local, o el del propietario que entra por el tailnet), pon el foco en el tablero o en la ventana de sesión. No son atajos globales. No se ha comprobado la compatibilidad de ningún modelo de teclado.

1. **Siguiente:** Pulsa `Option+]` en macOS o `Alt+]` en otros sistemas. Después de enviar un mensaje, vuelve a pulsar el atajo cuando quieras pasar a otra sesión. Si no has enviado nada y el campo está vacío, se omite la sesión durante 30 minutos, salvo que cambie de estado o llegue un evento nuevo. No se cambia de ventana si hay un borrador, una grabación, una composición de texto o un envío en curso.
2. **Micrófono:** Con el foco en la ventana de sesión, mantén pulsado `Option+[` o `Alt+[` mientras hablas. Al soltarlo, se envía lo que dijiste. Sin teclado de macros, mantén pulsado `Space` con el campo vacío: empieza a escuchar al instante y al soltar se envía (una pulsación de menos de 0,4 s se ignora). Si quieres revisar el texto antes, pulsa la tecla brevemente (o el botón del micrófono) para seguir grabando y vuelve a pulsarla para insertarlo en el campo. Necesitas permiso para usar el micrófono y un motor de reconocimiento de voz local o uno compatible en el navegador. Los navegadores solo abren el micrófono en una dirección HTTPS o en localhost del equipo del tablero: en una dirección `http://` de la tailnet, `Space` con el campo vacío es solo un espacio, y `Option+[` o el botón del micrófono avisan de que la voz necesita HTTPS. Si está configurado el Tailscale Serve del propietario, indican la dirección HTTPS que hay que abrir.
3. **Enviar:** Revisa el texto y pulsa `Enter` en el campo para enviarlo si la sesión admite entrada. Durante la grabación, `Enter` la detiene y envía la transcripción sin pasar por la revisión. Para cancelar la grabación, pulsa `Esc`.

Viene desactivada. El botón **Open in board** de la cabecera (muestra una terminal `>_` cuando está desactivado y una ventana dentro del tablero cuando está activo) la activa solo en ese navegador, y al pulsarlo otra vez se desactiva. Mientras está activa, un clic en una sesión abre una ventana dentro del tablero en lugar de saltar a la terminal. Un tablero remoto no tiene ese botón: allí un clic siempre abre la ventana de sesión. Es experimental: puede cambiar o desaparecer, y escribe en terminales reales, así que lee antes los límites.

Con **Open in board** activado, tanto las sesiones de terminal de herdr como las de herdr-core (apps de escritorio Ovis y Herdr) se abren dentro del tablero. La ventana tiene una pestaña de chat y una de terminal; una sesión sin historial de chat legible se abre en la pestaña de terminal. En las sesiones de app, el campo del chat envía el texto no vacío junto con Enter en un solo paso (nunca deja texto sin Enter). Para ello el estado del agente que informa el núcleo debe ser `idle`, `working` o `done`. Con `idle` y `working` el núcleo solo escribe si el estado sigue igual; `done` no tiene esa condición, pero el núcleo nunca escribe en un programa que se declara bloqueado. Los agentes que informan su propio estado (como OMO) no necesitan la pantalla de entrada de Claude; su aviso de bloqueo es lo que detiene la entrada. Esc y Ctrl+C se pueden enviar desde cualquier conexión con escritura.

Cuando la pantalla muestra una pregunta corriente de Claude Code, la ventana muestra sus opciones como botones. Eso incluye las sesiones de app (herdr-core) y el formulario de varias preguntas de Claude Code (la fila de pestañas encima de la pregunta). Una opción que abre un campo de texto libre (Type something) no aparece como botón. La ventana de preguntas de OMO (Ask user) también tiene botones cuando es una sola pregunta de una sola opción; el botón envía solo la tecla del número, porque OMO envía la respuesta al pulsar el número. Las ventanas de OMO con varias preguntas o selección múltiple y su línea de texto libre (Type your own answer) no tienen botones; respóndelas en la pestaña de terminal. Codex 0.172 no tiene herramienta para preguntar en su modo por defecto, así que Codex no tiene botones de respuesta. Los adjuntos (el botón +, pegar o arrastrar y soltar) también funcionan en las sesiones de app: allí cada ruta de archivo, imágenes incluidas, se añade al final del mensaje y se envía con Enter de una vez, y el agente lee el archivo de esa ruta. En los desks de herdr las imágenes se pegan por separado.

Mientras una sesión espera una pregunta o una confirmación, avisos de permisos incluidos, el botón **Answer in terminal** cambia la ventana a la pestaña de terminal. Esa pestaña es la terminal real: las teclas que escribes ahí y las de la fila de teclas van directas a la terminal, sin comprobar la pantalla. Responde mirando la pantalla.

Los botones de respuesta y el campo del chat leen la pantalla y después pulsan la tecla, así que la pantalla todavía puede cambiar entre medias. En las sesiones de app, el núcleo también puede retener una tecla un momento mientras alguien escribe en la app. Las comprobaciones acortan ese margen, pero no lo eliminan. Los selectores de modelo, effort, modo de permisos y ultracode también funcionan en las sesiones de app de Claude Code: el comando (`/model`, `/effort`) se pega y se envía en una sola petición al núcleo solo mientras la pantalla sigue igual y la sesión está inactiva, y cada tecla dentro del selector se envía solo mientras la pantalla sigue siendo aquella para la que se eligió. Las sesiones de OMO y Codex muestran el modelo y el nivel de razonamiento leídos de su historial como indicadores que no se pueden pulsar (Codex, solo con la conversación confirmada); cámbialos dentro de ese agente, en la pestaña de terminal.

#### Pestaña de terminal

- **Una terminal real.** En una conexión con escritura (local y propietario remoto), la pestaña de terminal hace attach a la terminal de la sesión con xterm.js, dibuja sus bytes tal cual y envía lo que escribes sin cambios. Funciona en desks de herdr y en sesiones de app. El attach necesita `python3` en el equipo del tablero y se rechaza en Windows. Las conexiones de solo vista y de solo lectura, y un attach fallido, muestran en su lugar lecturas repetidas de la pantalla.
- **Tamaño de la ventana.** Al hacer attach, la terminal real toma las filas y columnas de la ventana (como en Paseo y Ovis), así que una ventana de app que muestre la misma sesión la sigue. El tamaño de letra se elige según el ancho de la ventana para que quepan 80 columnas, entre 10 y 14 px. Cerrar la ventana o detener el tablero (SIGTERM o SIGINT) devuelve el tamaño que tomó la ventana.
- **Toma de control.** La terminal de un desk de herdr admite una sola pantalla a la vez. Cuando otra pantalla (otro dispositivo incluido) abre la pestaña de terminal de la misma sesión, la pantalla conectada antes muestra «Another screen took this terminal» y pasa a releer la pantalla; **Take back** vuelve a conectarla. Las sesiones de app (herdr-core) admiten varias pantallas a la vez, así que allí no hay toma de control.
- **Fila de teclas.** Bajo la terminal siempre hay 13 teclas, también en escritorio: Esc, Tab, Ctrl, ↑, Shift, teclado, micrófono, Alt, Paste, ←, ↓, →, Enter. Ctrl, Alt y Shift se quedan fijadas hasta la siguiente tecla y luego se apagan. La tecla de teclado abre y cierra el teclado del teléfono. **Paste** lee el portapapeles y lo pega; donde no se puede leer (por ejemplo, en una dirección `http://` de la tailnet) abre un cuadro donde pegar el texto, y Enviar lo pega en la terminal.
- **Línea de entrada del teléfono.** En teléfonos (pantallas táctiles) hay una línea de texto bajo la terminal donde el teclado del teléfono compone el texto. Enviar (Enter) pega el texto en la terminal y pulsa Enter. Con Ctrl, Alt o Shift fijados, exactamente un carácter se envía como combinación de teclas (como Ctrl+C) sin Enter. Una línea enviada antes de que la terminal se conecte se queda en el campo con un aviso.
- **Junto a otros paneles.** Mientras se muestra la guía de primer uso no se abre ninguna ventana de sesión. Si hay ventanas de sesión abiertas, la guía no aparece; un aviso pide cerrarlas, y la guía automática vuelve la próxima vez que se abre el tablero. En anchos de escritorio, los paneles de Ajustes y Nueva sesión se abren en la zona del tablero junto a las ventanas abiertas en vez de taparlas. Donde una ventana cubre todo el tablero (teléfonos y similares), se abren encima.

#### Detalles de la entrada

La pestaña de chat y los indicadores de estadísticas funcionan en las sesiones de Claude Code y OMO (sesiones de app incluidas). Las sesiones de Codex los tienen solo cuando whosup confirma la conversación de ese panel: arranca codex con `--no-daemon` e instala su hook SessionStart ([docs/codex-session-hook.md](docs/codex-session-hook.md)). Si no se confirma, la pestaña de chat explica el motivo en una línea (modo daemon compartido, sin registro del hook, aún sin confirmar o sin archivo de historial) y la ventana muestra la pestaña de terminal. Los botones de respuesta funcionan en Claude Code y OMO. La lista `/` ofrece los comandos y skills de Claude Code, las plantillas de prompt (`/<nombre>`) y skills (`/skill:<nombre>`) de OMO, y los comandos integrados de Codex (Codex 0.172 no lee `~/.codex/prompts`, y sus skills se invocan con `$<nombre>`, no con `/`, así que ninguno de los dos se lista). Los indicadores que cambian modelo, effort, modo de permisos o ultracode son exclusivos de Claude Code. Otros agentes pueden usar la pestaña de terminal, pero no se ha verificado la compatibilidad de sus pantallas de pregunta ni de su entrada; usa la pestaña de terminal o la terminal original cuando el popup rechace la entrada.
- **Qué puede enviar la pestaña de chat.** En una conexión con escritura (local o del propietario remoto), el texto y las teclas normales del chat requieren una sesión inactiva, terminada o trabajando con una pantalla de entrada reconocida. Esc y Ctrl+C se saltan la comprobación del estado de la pregunta solo después de encontrar el pane; no son excepciones a las restricciones de solo vista o solo lectura. Las teclas escritas en la pestaña de terminal no pasan por esta comprobación.
- **Confianza, permisos y planes no tienen botones de respuesta.** Ante la pregunta de confiar en la carpeta, un cuadro de permisos, la aprobación de un plan o cualquier selector que whosup no sepa clasificar, la ventana no muestra botones de respuesta y bloquea la entrada de texto. La ventana de permisos de OMO (Permission required) y la de aprobación de Codex (Would you like to run the following command?) se tratan igual. Responde con **Answer in terminal** o usa **Open native terminal**, que solo aparece en una pantalla abierta en el equipo del tablero.
- **Solo preguntas normales, y solo las actuales.** Los botones de respuesta aparecen para una pregunta corriente de elegir opción, leída de la pantalla en ese momento. Cada botón queda ligado a esa pregunta y a esa pantalla. Si alguna de las dos ha cambiado cuando haces clic, no se envía nada: la ventana muestra el estado nuevo y eliges otra vez. Un clic antiguo nunca se reenvía. Lo mismo vale en las sesiones de app y en las preguntas de OMO.
- **No es atómico.** herdr no puede comprobar una pantalla y escribir en ella en un solo paso. whosup vuelve a leer la sesión justo antes de cada pulsación de un botón de respuesta o del campo del chat, pero la terminal puede cambiar en ese intervalo, porque el agente avanzó o alguien escribió en la terminal real. Las comprobaciones reducen la probabilidad de que una tecla caiga en la pregunta equivocada. No la eliminan. No trates la ventana como una barrera de seguridad y usa la terminal cuando una tecla equivocada salga cara.

#### Entrega y privacidad

- **Envíos fallidos.** Si un envío se rechaza o falla, tu borrador se queda en el cuadro.
- **Límites de entrega.** Las acciones del popup con identificador reutilizan el resultado pendiente o completado hace menos de cinco minutos, para el mismo destino y objeto de base de datos dentro de este proceso del servidor. Se conservan hasta 1.024 solicitudes por base de datos; al llenarse, se rechazan las nuevas. No es una entrega exactly-once duradera: reiniciar, sustituir la base de datos o caducar el resultado termina la protección, y los clientes sin identificador no la tienen. Aunque se pierda la respuesta, la entrada puede haber llegado. Comprueba el terminal original antes de volver a enviar; cada nueva acción deliberada recibe otro identificador.
- **Qué se guarda.** Una entrada aceptada intenta guardar un evento `owner_input` en la base de datos local de whosup: las primeras 500 unidades de cadena JavaScript del texto; los nombres de teclas y controles; y el identificador de pregunta con la opción elegida o la cancelación. Los rechazos de las comprobaciones guardan solo el tipo de operación y el motivo; no todos los fallos generan un evento. Un fallo al guardar no deshace la entrada enviada. No hay caducidad automática de eventos ni visor de ese historial en el tablero; `/api/events` envía avisos de cambios, no esas filas. Los programas con acceso a la base de datos pueden leerlas. El texto enviado también puede aparecer en pantallas o chats visibles en solo lectura, y el agente receptor puede enviarlo a su proveedor. Los adjuntos se guardan en una carpeta temporal por usuario; las carpetas antiguas se limpian al subir otros archivos, no mediante un temporizador que garantice borrarlos a los siete días. Lo que escribes en la pestaña de terminal no guarda contenido: cada flujo conectado añade un solo evento `owner_input` (kind `terminal`) con el número de bytes transmitidos.
- **Entrada de voz (local, opcional).** El servidor ejecuta un programa local para transcribir. Una ruta existente en `WHOSUP_STT_BIN` tiene prioridad; si no, busca `mlx_whisper` y después `whisper`. La ruta indicada se clasifica como MLX si su nombre contiene `mlx`; si no, como Whisper. `WHOSUP_STT_MODEL` cambia el modelo por defecto (`mlx-community/whisper-large-v3-turbo` para MLX, `turbo` para Whisper). Tras el éxito o el fallo se intenta borrar la carpeta temporal de la grabación. Si no encuentra motor, la interfaz puede usar `SpeechRecognition` o `webkitSpeechRecognition`; ese servicio del navegador puede procesar el audio en remoto. En esta actualización de la documentación no se ejecutó ningún motor STT ni servicio de voz del navegador, así que no se garantiza compatibilidad de plataforma ni procesamiento sin conexión. Las conexiones remotas de solo vista y las de solo lectura no pueden usar la voz; el propietario remoto sí, en una dirección HTTPS (Tailscale Serve). Con MLX, al empezar a grabar se lanza también un proceso de Python que carga el modelo, y el texto llega en cuanto dejas de hablar. Ese proceso atiende una grabación y termina (o a los 5 minutos sin uso). Cada grabación tiene un único límite de transcripción de 90 segundos: si ese proceso muere sin responder, el programa transcribe en el tiempo que queda; si se agota el límite, esa grabación falla.
- **Plataformas.** El attach de la pestaña de terminal necesita `python3`, y el código lo rechaza explícitamente en Windows. La búsqueda de STT usa convenciones de rutas POSIX; no se han verificado los adjuntos ni la voz en Windows. Las conexiones remotas de solo vista y las de solo lectura solo releen la pantalla y nunca hacen attach; el propietario remoto hace attach como un usuario local.

Aceptar la entrega y guardar la auditoría son resultados distintos. Si una entrada aceptada devuelve `audit.ok=false`, la ventana local avisa de que la entrega fue aceptada pero no se pudo guardar el registro, incluso si se cierra el popup. No restaura esa entrada como borrador sin enviar. Los rechazos siguen mostrando su motivo. El popup nunca reintenta automáticamente y la protección contra duplicados no se comparte entre procesos del servidor.

Los eventos de respuestas a preguntas normales también guardan el resultado `confirmed` del servidor, no una declaración del cliente: `true` significa que el servidor envió Enter tras comprobar el estado actual (en una pregunta de OMO, que se envía con el número, que envió ese número tras la comprobación); `false`, que envió la opción o cancelación sin ese Enter. Ningún valor demuestra que el agente recibiera o procesara la entrada. `source: 'owner'` clasifica la acción de la API local; no autentica a una persona. El envío al terminal y el guardado del evento no son atómicos, y un fallo de la base de datos puede dejar la auditoría sin esa fila.

### Abrir el tablero en tu tailnet

`WHOSUP_TAILSCALE` no está definida por defecto, y el tablero solo escucha en 127.0.0.1. Pon `WHOSUP_TAILSCALE=1` en `.env` y reinicia para que escuche también en la dirección IPv4 de Tailscale de este equipo, en el mismo puerto. No se enlaza a 0.0.0.0 ni a direcciones LAN o públicas. La comprobación de Host acepta nombres y direcciones localhost; con tailnet activado, también acepta la dirección del tailnet o el nombre MagicDNS de este equipo desde pares del tailnet. Una conexión remota con Host localhost no obtiene la autorización de escritura local: esta depende también de ambos extremos del socket y de las cabeceras de reenvío, no solo de Host. Si Tailscale no está en marcha, el tablero arranca solo en 127.0.0.1 y anota el motivo en el registro.

Una conexión directa por el tailnet desde tu propio dispositivo funciona como el tablero local (consulta el trabajo remoto del propietario más abajo). whosup pregunta al cliente local de Tailscale (`tailscale whois`) a quién pertenece la dirección del tailnet que se conecta y lo vuelve a comprobar como mucho cada 30 segundos por dirección: el dispositivo no debe tener etiquetas y debe pertenecer al mismo inicio de sesión que este nodo servidor sin etiquetas. El dispositivo de otra persona, un nodo con etiquetas o cualquier error de consulta quedan en solo lectura, y con `WHOSUP_READONLY=1` todos quedan en solo lectura. Las conexiones de solo lectura pueden leer el tablero y, en una ventana de sesión, la pantalla reflejada, el estado de la sesión (modelo y nivel de razonamiento incluidos), el chat y la lista de comandos. Con cualquier agente, el chat solo lleva peticiones, respuestas y un resumen de una línea de cada llamada a herramienta, nunca la salida de las herramientas ni el razonamiento interno (thinking); la lista de comandos lleva nombres y descripciones: comandos y skills de Claude Code, nombres de plantillas de prompt y skills de OMO (de la carpeta del agente y de `.agents/skills` en la carpeta de la sesión) y comandos integrados de Codex. La vista Live, las sugerencias de archivos, el texto, las teclas, las respuestas, las subidas y las peticiones de voz se rechazan, y no pueden cambiar los ajustes ni nada más del tablero.

Antes de activarlo:

- **No hay inicio de sesión.** Todos los dispositivos y usuarios a los que las reglas de acceso de tu tailnet dejan llegar a este equipo pueden leer el tablero, sus ajustes, las pantallas de las terminales y el historial de chat. Solo tus dispositivos sin etiquetas pueden enviar entradas, y eso incluye cualquier máquina sin etiquetas con tu cuenta iniciada (servidores, VM); etiqueta esas máquinas o restringe las reglas de acceso si no deben operar el tablero.
- **No pongas un proxy inverso ni un túnel delante de la escucha en 127.0.0.1.** Esa escucha es la que tiene privilegios: una petición desde este ordenador con `Host` localhost y sin cabeceras de reenvío cuenta como tú sentado delante, con todos los permisos de entrada. Un proxy que reescribe `Host` y quita esas cabeceras se los entrega a cualquiera que llegue al proxy.

**Trabajo remoto del propietario (opcional).** En la conexión directa por el tailnet, tus propios dispositivos ya trabajan como propietario. Tailscale Serve es otra vía con los mismos permisos, por HTTPS y sin activar la escucha directa. Usa una escucha de loopback separada (`WHOSUP_OWNER_SERVE_PORT`) y Tailscale Serve privado, nunca Funnel. Abre la raíz de `WHOSUP_OWNER_SERVE_ORIGIN` en el navegador. Solo el destino interno de Serve lleva la clave `WHOSUP_OWNER_SERVE_KEY`; no la incluyas en enlaces ni registros. El propietario verificado del nodo sin etiquetas trabaja como si estuviera ante el equipo: abre sesiones de herdr y herdr-core en la ventana del tablero, crea sesiones en cualquier carpeta de su directorio personal y en cualquier escritorio con el comando guardado o uno escrito, envía cualquier texto, incluidos comandos `/` y líneas `!`, adjunta archivos e imágenes, usa las teclas de terminal, los selectores de modelo, esfuerzo, modo de permisos y ultracode, la entrada de voz, la pestaña de terminal y el botón **Next** (Option/Alt+]), marca, fija, guarda, cierra y reanuda sesiones, enciende y apaga escritorios y cambia ajustes. Solo quedan fuera las acciones sobre la propia pantalla del servidor: ninguna acción remota trae al frente una ventana allí y la app Ovis no se puede iniciar de forma remota. Cuando la pestaña de terminal hace attach, la terminal real toma el tamaño de esa ventana (el del móvil, en un móvil) y recupera su tamaño al cerrarla. Un desk de herdr admite una sola pantalla a la vez, así que abrir la pestaña de terminal de la misma sesión en otro dispositivo toma el control de la pantalla anterior. `WHOSUP_READONLY=1` prevalece. [Configuración completa](README.md#owner-only-work-through-tailscale-serve-opt-in).

Los navegadores solo permiten el micrófono y el portapapeles en HTTPS o en el `127.0.0.1` de este equipo. En la dirección `http://` de la tailnet no funciona la entrada de voz, y el tablero muestra en su lugar el origen HTTPS de Serve que hay que abrir; la tecla **Paste** abre un cuadro donde pegar el texto y lo envía a la terminal. Las alertas del navegador también necesitan HTTPS o localhost del equipo del tablero: en una dirección `http://`, el botón de la campana y los Ajustes explican por qué están desactivadas. Las alertas de macOS aparecen en el equipo del tablero, esté abierta o no la pestaña del tablero. En el teléfono, la pestaña de terminal añade una línea de texto bajo la terminal: el teclado del teléfono compone ahí el texto (coreano, japonés, chino, etc.) y **Enter** lo envía a la terminal. Con Ctrl, Alt o Shift fijados, un solo carácter se envía como combinación de teclas, sin Enter.

---

## Ajustes

Pon líneas `KEY=value` en el `.env` dentro del directorio de configuración del plugin (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` si se ejecuta fuera de herdr). El archivo solo se lee cuando `start` lanza el servidor, así que tras un cambio ejecuta la acción `stop` y luego `start`. Un valor puesto aquí gana a la detección automática; **settings** gana a ambos (ver [De dónde sale cada valor](#de-dónde-sale-cada-valor)). La acción `desks-apply` no lee `.env`; toma el comando del agente de `agent_cmd` en `desks.json`.

| Clave | Valor por defecto | Significado |
|---|---|---|
| `PORT` | 4790 | si está ocupado, se usa el siguiente puerto libre |
| `OPEN_BROWSER` | 1 | abre la pestaña una vez cuando arranca el tablero (al arrancar herdr o justo después de instalar) |
| `AGENT_CMD` | claude | comando que usan resume y new session; pon aquí tu wrapper; **settings** puede sustituirlo |
| `FRONT_APP` | automático | Aplicación de la ventana de terminal (macOS / Windows). |
| `STALE_DAYS` (o `WHOSUP_STALE_DAYS`) | 3 | días sin actividad antes de marcar una sesión como candidata a guardar |
| `WHOSUP_READONLY` | 0 | 1 = vista de solo lectura: sin cambios ni lista de carpetas |
| `WHOSUP_TAILSCALE` | desactivado | con `1` (o `on`, `true`, `yes`) el tablero se abre también en la dirección de Tailscale de este equipo: tus dispositivos trabajan como propietario y los demás solo ven. Consulta [Abrir el tablero en tu tailnet](#abrir-el-tablero-en-tu-tailnet) |
| `WHOSUP_STT_BIN` · `WHOSUP_STT_MODEL` | auto · según el motor | entrada de voz en la [ventana de sesión experimental](#ventana-de-sesión-experimental): la ruta de `mlx_whisper` o `whisper` y el modelo que usa |
| `WHOSUP_SEEN_SNOOZE_MIN` · `WHOSUP_RENOTIFY_MIN` · `WHOSUP_RENOTIFY_MAX` · `WHOSUP_GONE_MISSES` · `WHOSUP_STALE_COLLECT_SEC` · `WHOSUP_CLOSED_KEEP_DAYS` · `WHOSUP_OS_NOTIFY` · `WHOSUP_UNREACHABLE_TTL_H` · `WHOSUP_SPLIT_PCT`  |  30 · 15 · 4 · 3 · 30 · 7 · 0 · 24 · 0 | Solo por variables de entorno: `WHOSUP_GONE_MISSES`, `WHOSUP_STALE_COLLECT_SEC`, `WHOSUP_UNREACHABLE_TTL_H`. |
| `WHOSUP_INTERVAL` | 3 | segundos entre recogidas |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | dónde buscan resume y la última petición las conversaciones de Claude Code |
| `HERDR_BIN_PATH` (o `HERDR_BIN`) | automático | ruta del ejecutable de herdr; si no se define, se prueba `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin` y luego `PATH` |
| `WHOSUP_RUNTIMES` | auto | qué leer: `auto` (desks de herdr y sesiones de herdr-core, lo que haya), `herdr` o `herdr-core` |
| `HC_SOCKET` · `HC_SESSION` | automático · `default` | leer solo este núcleo de herdr-core: su socket, o su nombre (el socket se toma entonces solo del `core.lock` de ese núcleo, que respeta `XDG_STATE_HOME`). Con cualquiera de los dos, `WHOSUP_CORES` y la detección automática no añaden ningún otro núcleo. Un `HC_SESSION` que no cumple la regla de nombres de núcleo (mira `WHOSUP_CORES`) se ignora, como si no estuviera definido |
| `WHOSUP_CORES` | automático | qué otros núcleos de herdr-core leer, además del de la app Herdr (`default`): nombres de núcleo separados por comas, `all` (todos los núcleos que dejaron un `core.lock` y tienen su socket) o `none` (solo el núcleo de la app Herdr). Sin definir, la detección automática añade los núcleos de las [apps que ejecutan su propio núcleo](#apps-que-ejecutan-su-propio-núcleo). Un nombre de núcleo son letras, dígitos, `.`, `_` y `-`, hasta 80 caracteres; `.` y `..` se rechazan. Cuando dos nombres apuntan al mismo socket, ese núcleo se lee una sola vez, con el primer nombre |
| `WHOSUP_CLICK_TARGET` | terminal | Solo herdr: `terminal` / `web`. El valor antiguo `both` se interpreta como `terminal`. |
| `WHOSUP_CORE_TARGET` | app | `terminal` / `app`. Para herdr-core, elige Terminal (`hc attach`) o Aplicación. En Aplicación puedes elegir Herdr u Ovis. La sesión no cambia de núcleo. |
| `WHOSUP_CORE_APP` | automático | `herdr` / `ovis`. Aplicación preferida para la ruta Aplicación. Sin valor, sigue el núcleo de la sesión. Si la aplicación elegida no usa el núcleo de la sesión, whosup abre un terminal conectado a ese núcleo. |
| `WHOSUP_WIN_SHELL` | `auto` | Shell de las ventanas de terminal en Windows: `auto` / `powershell` / `pwsh`. |
| `WHOSUP_DESK_RESUME` | on | si al encender un desk se reanudan las conversaciones que estaban en marcha antes de apagarse: `on` (siempre), `ask` (el tablero pregunta cada vez que enciendes uno), `off` (nunca). *Resume conversations when a desk starts* en **settings** lo cambia |
| `HERDR_APP_BIN` · `HERDR_APP_NAME` · `HC_BIN` | `herdr-app` · `Herdr` · `hc` | el comando de la app Herdr (saltar, pestaña nueva, cerrar un espacio), la app que se trae al frente en macOS y el comando para abrir una sesión de la app Herdr en una ventana de terminal. El nombre de la app se toma en este orden: `HERDR_APP_NAME` > el nombre que encontró la detección automática > `Herdr`. `HERDR_APP_NAME` se usa solo para la app Herdr, nunca para [el núcleo de otra app](#apps-que-ejecutan-su-propio-núcleo) |

Para aislar las pruebas no basta con cambiar el puerto. Usa un directorio personal temporal, `WHOSUP_STATE_DIR`, `HERDR_PLUGIN_STATE_DIR` y `HERDR_PLUGIN_CONFIG_DIR` vacíos, otro puerto y perfil de navegador, y escritorios y sockets de prueba. Desactiva la tailnet y la apertura automática del navegador. No uses una base de datos ni un motor en producción. Si `WHOSUP_DB` ya está definido, apunta a un archivo del directorio temporal de estado. Usa `WHOSUP_TAILSCALE=0` y `OPEN_BROWSER=0`.

### Desks (opcional)

Si prefieres una disposición fija, por ejemplo un desk por monitor, descríbela una vez y deja que whosup la cree:

```json
{ "agent_cmd": "claude",
  "desks": [
    { "session": "main", "note": "left monitor", "agent": true,
      "panes": [ { "label": "api", "cwd": "~/src/api" }, { "label": "web", "cwd": "~/src/web" } ] },
    { "session": "side", "panes": [ { "label": "notes", "cwd": "~/notes" } ] }
  ] }
```

Guárdalo como `desks.json` en el directorio de configuración del plugin (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` si se ejecuta fuera de herdr) y ejecuta `herdr plugin action invoke fivetaku.whosup.desks-apply`. Solo añade lo que falta. Abre una terminal por desk donde prefieras (`herdr --session main`).

### Restauración de agentes

herdr puede volver a lanzar los agentes por sí mismo tras reiniciar el equipo (`[session] resume_agents_on_restore`, activado por defecto en herdr). Si lanzas tus agentes mediante un wrapper, pon eso en `false` y usa el **resume** de whosup, para que se use tu wrapper. Con `false`, al encender un desk apagado desde el tablero (**start**), whosup reanuda las conversaciones que estaban en marcha en sus sesiones cuando se apagó; las sesiones en las que herdr ya relanzó un agente no se tocan. Si está activado (también cuando config.toml no lo indica), herdr recupera las conversaciones y whosup no escribe nada. *Resume conversations when a desk starts* en **settings** (`WHOSUP_DESK_RESUME`) solo decide lo que reanuda whosup. Una conversación que no se reanudó al encender queda en su sitio como una sesión vacía y aún puedes reanudarla con **resume** una a una. En los desks de la app Herdr, whosup reanuda las conversaciones sea cual sea este ajuste de herdr, y las que no se reanudaron quedan en las sesiones cerradas.

---

## Configuración por entorno

### Instalación independiente

Cuando este ordenador no tiene herdr pero sí herdr-core (la app de escritorio Herdr, u otra app que ejecuta su propio núcleo), el [instalador de una línea](#inicio-rápido) instala whosup solo. Para tomar este camino tenga lo que tenga el ordenador, ejecuta `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_INSTALL_MODE=standalone sh`. Se rechaza si whosup ya está aquí como plugin de herdr, para que un ordenador no tenga dos tableros.

Dónde queda cada cosa:

| Qué | Dónde |
|---|---|
| El programa | `~/.local/share/whosup/app` (`$XDG_DATA_HOME/whosup/app` si `XDG_DATA_HOME` está definido) |
| El registro de instalación (`install.json`) | Junto al programa: `~/.local/share/whosup/install.json`. Guarda las carpetas y el Node que usa esta instalación, para que el comando `whosup` y el arranque al iniciar sesión usen siempre los mismos. Si ese Node ya no está, o ha dejado de ser 22.13 o más reciente, se busca otro |
| El comando `whosup` | `~/.local/bin/whosup` |
| Ajustes (`.env`, `setup.json`) | `~/.config/whosup` |
| Estado (base de datos, `auto.json`, registros) | `~/.local/state/whosup` (`$XDG_STATE_HOME/whosup`). Si ya ejecutabas whosup a mano desde una carpeta, se sigue usando `~/.config/whosup`, así que tu historial se mantiene |

Un `XDG_DATA_HOME` o `XDG_STATE_HOME` que no sea una ruta absoluta se ignora.

Si `~/.local/bin` no está en tu PATH, el resumen escribe el comando con su ruta completa y lo avisa. Si en `~/.local/bin` ya hay otro programa llamado `whosup`, no se toca y el resumen da el comando largo que usar en su lugar.

El instalador trata con cuidado lo que ya está ahí:

- **Otra carpeta en el sitio del programa.** Si en el sitio del programa ya hay una carpeta que no puso el instalador de whosup, no se ejecuta ni se cambia nada de lo que contiene. El instalador lo dice y termina. Mueve la carpeta a otro sitio y ejecuta otra vez el instalador.
- **Dos instalaciones a la vez.** Si otra instalación de whosup sigue en marcha, la segunda lo dice y termina sin cambiar nada, por mucho que tarde la primera (puede estar esperando en una pregunta). `whosup uninstall` y `whosup autostart on` u `off` hacen lo mismo mientras hay una instalación o una actualización en marcha.
- **Una instalación que paras a medias** (Ctrl-C, también en una pregunta de first-run setup, o una terminal cerrada) se deshace. Una instalación nueva quita lo que había colocado. Una actualización vuelve a poner la versión que había antes y arranca otra vez el tablero si estaba en marcha; si ese tablero no se pudo arrancar otra vez, el instalador lo dice y lo arrancas con `whosup start`. En los dos casos se mantienen ajustes e historial.
- **Lo que dejó una instalación sin terminar** se quita solo después de detener el tablero arrancado desde ahí y desactivar el arranque al iniciar sesión. Si no se puede, la carpeta se deja como está, y el instalador dice qué hacer y termina con error.

El comando `whosup`:

| Comando | Qué hace |
|---|---|
| `whosup start` | Arranca el tablero |
| `whosup stop` | Detiene el tablero. En Linux detiene también el servicio de usuario `whosup.service`; si ese servicio no se detiene, indica el comando que hay que escribir y termina con error |
| `whosup status` | Si el tablero está en marcha, su dirección y si arranca al iniciar sesión |
| `whosup open` | Abre el tablero en tu navegador |
| `whosup setup` | Repite first-run setup en la terminal |
| `whosup update` | Lo sustituye por la versión más reciente. Ajustes e historial se mantienen, y un tablero que estaba en marcha vuelve a arrancar |
| `whosup uninstall` | Detiene el tablero, desactiva el arranque al iniciar sesión y borra el programa y el comando `whosup`. El Node propio de whosup (`~/.local/share/whosup/node`), si el instalador descargó uno, forma parte del programa y también se borra. Ajustes e historial se mantienen. Una app que el instalador puso por ti (la app Herdr, la app Ovis) no se borra: una línea lo dice, con el sitio donde está |
| `whosup uninstall --purge` | Lo mismo, y borra también ajustes e historial: las carpetas de ajustes y de estado anotadas en el registro de instalación, ninguna otra. Solo se borran cuando el programa se ha borrado por completo |
| `whosup autostart on` · `off` · `status` | Activa o desactiva el arranque al iniciar sesión, o lo muestra |
| `whosup help` | Muestra esta lista |

**Arranque al iniciar sesión.** Una instalación independiente nueva hace que el tablero arranque cada vez que inicias sesión: un LaunchAgent (`~/Library/LaunchAgents/dev.whosup.board.plist`) en macOS, un servicio `systemd --user` (`~/.config/systemd/user/whosup.service`) en Linux. Al arrancar así no se abre ninguna pestaña del navegador. Para desactivarlo:

```bash
whosup autostart off
```

`whosup autostart on` lo vuelve a activar. Una actualización respeta lo que elegiste. En Linux sin `systemd --user`, el tablero no arranca solo al iniciar sesión; el resumen lo dice y lo arrancas con `whosup start`.

En macOS, cuando el arranque al iniciar sesión queda configurado pero no se pudo cargar en ese momento, empieza en tu próximo inicio de sesión. El resumen de la instalación, `whosup autostart on` y `whosup status` lo dicen. Si `whosup autostart off` no puede borrar el archivo del elemento de inicio de sesión, indica el archivo que queda y termina con error. Si el gestor de servicios (launchd en macOS, systemd en Linux) todavía tiene el elemento de inicio de sesión, no dice que el arranque al iniciar sesión esté desactivado: indica el comando que hay que escribir y termina con error.

**Actualizar y quitar.** `whosup update` vuelve a descargar el instalador y lo ejecuta por el camino independiente. Ejecutar otra vez el instalador de una línea hace lo mismo. Si la versión nueva no termina de instalarse, un tablero que estaba en marcha no arranca en la versión nueva, o paras la actualización a medias, se vuelve a poner la anterior. Una instalación que usa el Node propio de whosup recibe la versión fija del instalador cuando su Node es más antiguo, sin preguntar (no con `WHOSUP_INSTALL_NODE=0`). Una instalación o actualización que no termina (falla, o Ctrl-C) quita el Node que descargó y vuelve a poner el de antes. El plugin de herdr nunca descarga un Node, pero usa el Node propio de whosup como última opción cuando existe. `whosup uninstall` conserva `~/.config/whosup` y la carpeta de estado salvo que añadas `--purge`, e indica qué borró y qué conservó. Si algo no se pudo borrar, también lo indica y termina con error (código de salida 1), para que lo borres tú. Si no se pudo desactivar el arranque al iniciar sesión, o en Linux no se pudo detener el servicio de usuario, se detiene ahí y deja el programa en su sitio. Una carpeta en el sitio del programa que no puso el instalador se deja como está.

### Opciones del instalador

Ponlas delante de `sh` en la línea, por ejemplo `curl -fsSL https://raw.githubusercontent.com/fivetaku/whosup/main/install.sh | WHOSUP_NO_LOGIN_START=1 sh`. Se leen del entorno del comando de instalación, no de `.env`.

| Variable | Qué hace |
|---|---|
| `WHOSUP_INSTALL_MODE=plugin` o `standalone` | Toma ese camino tenga lo que tenga el ordenador |
| `WHOSUP_ENV=herdr-app`, `ovis-app` o `herdr` | En un ordenador sin nada donde ejecutar sesiones: instala eso sin preguntar. Si este ordenador no puede instalarlo, se imprime el motivo y no se instala nada. No se usa cuando ya hay algo o se da `WHOSUP_INSTALL_MODE`; una línea lo dice |
| `WHOSUP_ENV_TIMEOUT=<segundos>` | Cuánto pueden tardar el instalador de herdr, o el instalador de una app y cada una de sus descargas, antes de pararlos (900 por defecto) |
| `WHOSUP_REF=<rama, etiqueta o commit>` | Instala esa versión en lugar de la rama por defecto |
| `WHOSUP_NO_SETUP=1` | No pregunta nada, tampoco qué instalar (se instala la opción por defecto); el tablero pregunta la primera vez que se abre |
| `WHOSUP_NO_AUTOSTART=1` | No arranca el tablero justo después de instalar |
| `WHOSUP_NO_LOGIN_START=1` | Instalación independiente: no configura el arranque al iniciar sesión |
| `CI` | Ninguna de las tres cosas anteriores: no pregunta, no arranca y no configura el arranque al iniciar sesión |
| `WHOSUP_LANG=ko` o `en` | Idioma de lo que imprime y pregunta el instalador (si no, coreano con una configuración regional coreana e inglés en cualquier otra) |

Los interruptores están apagados con valor vacío, `0`, `false`, `no` u `off`, y encendidos con cualquier otro valor.

### Apps que ejecutan su propio núcleo

Algunas apps de escritorio ejecutan su propio herdr-core, aparte del de la app Herdr. La app de escritorio Ovis es una de ellas. whosup encuentra estas apps solo (detección automática, carril L7) y muestra sus sesiones en el tablero, en un desk propio. No hay nada que configurar.

- **Sesión nueva, cerrar y reanudar funcionan desde el tablero mientras la app está en marcha.** whosup se lo pide al servidor local de la propia app en `127.0.0.1`; no lee ni usa ningún token. Una sesión nueva se abre como pestaña en el desk que elijas, o como un desk nuevo en esa app, y whosup escribe en ella tu comando de agente. Apagar y encender el desk no está disponible para estas sesiones.
- Al elegir Ovis para su propio núcleo, whosup usa el enlace de la aplicación si existe; si no, abre la URL de la sesión en una pestaña. Ovis 0.5.4 para macOS no tenía un controlador `ovis://`.
- whosup no inicia una aplicación cerrada para mostrar una sesión.
- **Un servidor que pide un token o un inicio de sesión** no se maneja desde el tablero, y whosup no lo rodea: sus sesiones solo se pueden ver y se puede saltar a ellas.
- **Un núcleo que ya no se lee:** si elegiste tú los núcleos (`WHOSUP_CORES`, `HC_SOCKET` o `HC_SESSION`), esa elección va primero: un núcleo que queda fuera no se lee aunque tenga sesiones abiertas, y esas sesiones pasan pronto a **recently closed**. Un clic en una de ellas antes de eso no abre nada, y el tablero avisa de que ese núcleo no se puede comprobar ahora.

Cómo se encuentra: whosup pregunta solo a servidores ovis en `127.0.0.1`, en los puertos 7317–7330 y en los puertos que figuran en el registro de puentes de ovis (`~/.config/ovis/bridges`, y su nombre antiguo `~/.config/herdr-web-ui/bridges`). Del registro usa solo el puerto y el número de proceso de cada entrada. El token no se extrae, no se guarda y no se escribe en ningún sitio. Una entrada se usa solo cuando su proceso sigue en marcha y, en macOS y Linux, es el que escucha en ese puerto (cuando eso no se puede comprobar, la entrada se usa como antes). Un servidor cuenta solo cuando responde como ovis y dice que muestra herdr-core; el nombre del núcleo es el que informa ese servidor. Un servidor ovis que muestra un desk de herdr se sigue usando como terminal web de ese desk, como antes.

Mientras el tablero está en marcha, vuelve a mirar el registro cada 10 segundos y detecta de nuevo cuando el servidor de una app aparece allí, desaparece o cambia de puerto. El servidor de una app recién arrancada puede no decir todavía el nombre de su núcleo; entonces el tablero vuelve a preguntar cada 5 segundos, durante un minuto como máximo.

Límites conocidos:

- Mientras el tablero está en marcha, solo se vigila el registro. Si una app que arrancaste después del tablero no aparece pasado un minuto más o menos (por ejemplo, porque su servidor no está en el registro), pulsa **re-detect** en **settings**.
- El núcleo de un servidor ovis protegido con token no se lee automáticamente. Su puerto aparece como "por comprobar". Puedes indicar el nombre del núcleo en `WHOSUP_CORES`.
- El nombre de la app solo se averigua en macOS.
- En la configuración poco habitual en la que `herdr-app` maneja más de un núcleo, un clic no salta a la sesión dentro de la app, porque `herdr-app` no puede saber de qué núcleo es una sesión. La sesión se abre en una ventana de terminal conectada a su propio núcleo (`hc attach`).

### App de escritorio Herdr

whosup lee las sesiones de la app de escritorio Herdr a través de herdr-core, el núcleo de la app. No hay nada que configurar si se cumple esto:

- **herdr-core está en marcha en este ordenador.** El núcleo escribe la ruta de su socket en `<state>/herdr-core/<session>/core.lock` (`<state>` es `XDG_STATE_HOME`, si no `~/.local/state`, y en Windows también `%LOCALAPPDATA%`; `<session>` es `HC_SESSION`, si no `default`); `HC_SOCKET` tiene prioridad. El socket de `core.lock` va primero; un socket que la detección automática vio antes solo se usa cuando falta `core.lock` o su socket, y nunca para un núcleo que nombraste con `HC_SESSION`. El núcleo cuenta como en marcha mientras su socket existe. whosup nunca arranca un núcleo.
- **`herdr-app` está en el `PATH`** (o define `HERDR_APP_BIN`): saltar, pestaña nueva y cerrar un espacio pasan por él. Sin él las sesiones se siguen leyendo.
- **`hc` está en el `PATH`** (o define `HC_BIN`): abre una sesión en una ventana de terminal cuando la app no tiene ninguna ventana abierta, o siempre con `WHOSUP_CORE_TARGET=terminal`.

La detección automática (carril L6) revisa el socket y `herdr-app` en cada arranque; first-run setup al instalar también los revisa, para decidir qué preguntar. Un clic en una sesión de la app Herdr la muestra en la app y trae la app (`HERDR_APP_NAME`, por defecto `Herdr`) al frente; sin ventana de la app, `hc attach <terminal>` se abre en una ventana de terminal. Con *Herdr app sessions open in* → terminal window en **settings** (o `WHOSUP_CORE_TARGET=terminal`), `hc attach` se abre siempre en una ventana de terminal, aunque la app esté abierta. `node scripts/doctor.mjs` da este núcleo (`default`, o `HC_SESSION`) por en marcha solo por su propio socket; [el núcleo de otra app](#apps-que-ejecutan-su-propio-núcleo) no cuenta.

Si sus sesiones no aparecen:

- `WHOSUP_RUNTIMES` debe ser `auto` (por defecto) o incluir `herdr-core`; solo `herdr` deja fuera la app.
- `HC_SOCKET`, `HC_SESSION` y `XDG_STATE_HOME`, si los defines para whosup, deben apuntar al mismo núcleo que usa la app.
- `node scripts/doctor.mjs` muestra la línea core (su socket, o *not running*), las carpetas de estado que miró y si encontró `herdr-app`; la acción `autoconf` muestra el carril L6 con su motivo (ver [De dónde sale cada valor](#de-dónde-sale-cada-valor)).
- En Windows aún no se ha comprobado si herdr-core escucha en una named pipe.

### Ovis para escritorios herdr

[ovis](https://github.com/devswha/ovis) es un cliente web para herdr (chat, terminal en vivo, app para móvil). whosup solo encuentra un ovis en marcha y rellena su dirección; nunca lo arranca ni lo detiene.

En macOS, el instalador de ovis.sh para el servidor Ovis 0.5.4 también activó `tailscale serve`: el puerto HTTPS 443 de la tailnet apuntaba a `127.0.0.1:7317`. Tras usar ese instalador, compruébalo con `tailscale serve status`. No fue el instalador de whosup ni da permiso de escritura en el tablero.

```bash
herdr plugin install devswha/ovis --yes          # según el INSTALL.md de ovis
herdr plugin action invoke devswha.ovis.start
```

- Como plugin de herdr, ovis arranca con herdr en `http://127.0.0.1:7317` y sigue el socket de la sesión de herdr (un desk en whosup) que lo arrancó.
- Un servidor ovis muestra un desk. Para otro desk, arranca otro servidor ovis en su propio puerto con `PORT` y `HERDR_SOCKET=~/.config/herdr/sessions/<nombre>/herdr.sock` (ver Configuration en el INSTALL.md de ovis). whosup mira los puertos 7317–7330 y los puertos del registro de puentes de ovis (ver [Apps que ejecutan su propio núcleo](#apps-que-ejecutan-su-propio-núcleo)).
- En cada arranque whosup revisa esos puertos (carril L7); first-run setup al instalar también los revisa, para decidir qué preguntar. Un puerto cuenta como ovis solo si `GET /api/health?scope=bridge` responde con los campos propios de ovis. El desk sale de `HERDR_SOCKET` (o `HERDR_SESSION`) del proceso que escucha en ese puerto, leído con `ps` en macOS y `/proc` en Linux. Para cada desk que lista herdr se rellena la dirección `http://127.0.0.1:<port>/?pane={pane}`. Cuando whosup conoce el `HERDR_SOCKET` del servidor y herdr lista un desk con el mismo nombre en otro socket (el mismo nombre en otro herdr), no se rellena nada y el puerto aparece como "por comprobar".
- En Windows, el puerto de Ovis no indica a qué escritorio corresponde. En **Settings > Connection**, busca el candidato firmado de Ovis que permite abrir la vista Web y selecciona el escritorio herdr en ejecución que sabes que muestra ese servidor. Asocia como máximo un candidato por escritorio. Si el socket no coincide, dos servidores indican el mismo escritorio o no puedes confirmar la correspondencia, déjalo sin asociar. No introduzcas una URL para saltarte la comprobación.
- Para herdr, elige Terminal o Web. Web necesita un Ovis detectado para ese escritorio. Elige también un terminal por si Ovis deja de responder. Estos destinos son locales. Desde una conexión remota, las tarjetas de herdr se abren dentro del tablero.

La dirección rellenada es `127.0.0.1`, así que se abre en el ordenador donde corre ovis. Abrir una terminal web desde el tablero requiere una conexión local con escritura. Para usar el tablero desde otro dispositivo, usa el acceso opcional por tailnet descrito arriba (solo lectura salvo tus propios dispositivos); no reenvíes el puerto local privilegiado del tablero. En el móvil, la app y el relay propios de ovis permiten acceder a ovis por separado (ver su README). En modo solo lectura se puede observar una sesión de herdr o herdr-core en la ventana experimental.

### Windows

whosup también funciona en Windows (Node y PowerShell, sin `sh`), solo como plugin de herdr: el instalador de una línea y la instalación independiente (comando `whosup`, arranque al iniciar sesión) son solo para macOS y Linux. El plugin tiene entradas solo para Windows que herdr ejecuta con `node`, así que se instala y arranca igual; las acciones llevan el prefijo `win-`:

```powershell
herdr plugin install fivetaku/whosup --yes
herdr plugin action invoke fivetaku.whosup.win-start
herdr plugin action invoke fivetaku.whosup.win-doctor    # revisión de solo lectura de esta máquina
herdr plugin action invoke fivetaku.whosup.win-autoconf  # lo que detectó la detección automática
```

Para arrancarlo a mano (desde la carpeta de whosup, en tu **sesión de escritorio**; no por SSH, donde las ventanas no se ven):

```powershell
node scripts\doctor.mjs                 # lo que whosup ve: Node, herdr, pipes, PowerShell, Windows Terminal, sesión de escritorio
node scripts\launch.mjs start           # igual que la acción start (también status · stop · open)
# o en primer plano; los ajustes van como variables de PowerShell (VAR=valor es sintaxis de sh y aquí no funciona):
$env:FRONT_APP='Windows Terminal'; node bin\whosup.mjs
```

- La detección automática se ejecuta antes de cada arranque. Al instalar (`launch.mjs install`) solo se comprueba Node: no se detecta, no se pregunta y no se escribe nada; `launch.mjs preflight` ejecuta la detección a mano. Con `wt.exe` en el `PATH`, el modo automático usa Windows Terminal; si no, usa el terminal predeterminado de Windows.
- Arrancado por SSH, o en la sesión 0 de Windows (un servicio; se mira `SESSIONNAME` y luego el número de sesión del proceso — una tarea de inicio de sesión en el escritorio no tiene `SESSIONNAME` pero cuenta como escritorio), whosup se considera remoto: no abre el navegador ni trae ventanas al frente (*Terminal app* = off), porque nada se vería en el escritorio. Arráncalo desde la sesión de escritorio para tener ventanas.
- En macOS y Windows, Desactivado no abre ninguna ventana. En Windows se eligen por separado la ventana (Windows Terminal o el terminal predeterminado del sistema) y el shell. Automático usa PowerShell 7 (`pwsh`) si está instalado; si no, usa Windows PowerShell.
- `node bin\whosup.mjs` no lee `.env`; `launch.mjs` y las acciones del plugin sí (solo líneas `KEY=value`, no se ejecuta nada).
- Necesita Node 22.13+ para Windows de [nodejs.org](https://nodejs.org) (o nvm-windows, Volta, fnm) en el `PATH`, y herdr en el `PATH` (o `HERDR_BIN_PATH`).
- Aún no comprobado en una máquina Windows: si la app de escritorio Herdr (herdr-core) escucha allí en una named pipe, y si herdr mantiene whosup en marcha después de que vuelva su hook de arranque. `win-doctor` muestra ambas cosas. Tampoco se ha comprobado allí si el tablero arranca solo justo después de instalar; si no arranca, ejecuta la acción `win-start`. En Windows la instalación no pregunta nada: herdr ejecuta el paso de instalación en una consola no visible (leído en el código de herdr, no comprobado en una máquina). En Windows se encuentran los puertos de ovis, pero no el desk que muestra cada uno, así que aparecen como "revisar".

### De dónde sale cada valor

Cada ajuste toma el primer valor que encuentra en este orden: **settings > variable de entorno (incluido `.env`) > detectado automáticamente > valor por defecto.** La detección automática nunca cambia un valor que pusiste en **settings** o en el entorno, y nunca escribe `.env` ni valores de **settings**.

- **settings**: se guarda en la base de datos de whosup de este ordenador y se aplica al momento. Vaciar un campo vuelve a la capa siguiente. Lo que eliges tú en first-run setup (**start with these**) se guarda aquí como valor puesto por ti; una fila que no tocaste no se guarda y sigue a la detección automática. Un número que escribes en first-run setup al instalar se guarda igual (ver más abajo).
- **Entorno / `.env`**: líneas `KEY=value` en el `.env` del directorio de configuración del plugin (`herdr plugin config-dir fivetaku.whosup`; `~/.config/whosup` fuera de herdr). Solo se lee cuando `start` lanza el servidor, así que tras editarlo ejecuta `stop` y luego `start`.
- **Detectado automáticamente**: se vuelve a comprobar antes de cada arranque y se escribe en `auto.json` en la carpeta de estado (la carpeta de estado del plugin en herdr; `~/.config/whosup` fuera de herdr). Al instalar no se escribe nada: allí la detección solo decide qué pregunta first-run setup. El servidor lee el archivo al arrancar si se acaba de escribir (misma plataforma, hace menos de 2 minutos); si no (p. ej. al ejecutar `bin/whosup.mjs` directamente), vuelve a detectar y reescribe el archivo, y si la detección falla arranca sin valores automáticos. **re-detect** en **settings** vuelve a comprobar sin reiniciar (`POST /api/autoconf/refresh`) y no cambia los valores puestos por ti; hasta que confirmas first-run setup, el tablero vuelve a detectar como mucho una vez cada 5 segundos, así que una terminal web iniciada después de whosup también aparece como opción.

**First-run setup al instalar.** Si instalas desde una terminal, las preguntas de first-run setup se hacen ahí mismo, solo en la primera instalación: una actualización o reinstalación no pregunta nada y no toca un tablero en marcha (si el tablero no está en marcha y herdr sí, lo arranca; si herdr no está en marcha, la instalación dice que escribas `herdr`). Enter deja el apartado en detección automática; un número se escribe en `setup.json` en el directorio de configuración del plugin, y el servidor del tablero lee ese archivo (al arrancar y mientras está en marcha) y guarda el número como valor puesto por ti. Una vez elegido al menos un número, o respondidas todas las preguntas (también solo con Enter: entonces `setup.json` guarda solo una marca de que first-run setup está hecho, sin fijar ningún valor, y esos apartados siguen la detección automática), el tablero ya no muestra first-run setup por sí solo. Una pregunta sin respuesta durante 120 segundos se queda con el valor detectado automáticamente, igual que todas las siguientes. Si no se eligió ningún número y no se respondieron todas las preguntas (nada que preguntar, sin terminal, sin ninguna entrada o se acabó el tiempo), no se guarda nada y el tablero muestra first-run setup una vez la primera vez que se abre, con lo que detecte entonces (una terminal web que arrancó más tarde también está entre las opciones). Ctrl-C en una pregunta cancela la instalación entera: la misma señal termina `herdr plugin install`, así que no se instala nada y no se guarda nada, tampoco los números ya escritos, y no se imprime nada más (si el comando de instalación sobrevive a la señal, solo se omiten las preguntas: una primera instalación pregunta entonces la primera vez que se abre el tablero, y una instalación que vuelve a preguntar deja tus ajustes como están). No se pregunta nada cuando la instalación corre en segundo plano en la terminal (`… &`) ni en Windows, donde herdr ejecuta el paso de instalación en una consola no visible. Para que vuelva a preguntar, actualiza o reinstala con `WHOSUP_SETUP=1`, o ejecuta `node scripts/setup.mjs` desde la carpeta de whosup (ahí Ctrl-C simplemente lo detiene, sin guardar nada). `WHOSUP_SETUP=1` no funciona en Windows, donde la instalación no pregunta nada: ahí ejecuta `node scripts\setup.mjs` a mano, o usa **open first-run setup again** en **settings**. Cuando vuelve a preguntar, Enter deja el apartado como está ahora (un valor que pusiste antes se mantiene). Con un tablero en marcha, los números elegidos con `node scripts/setup.mjs` le llegan sin reiniciar; los elegidos durante una actualización o reinstalación se aplican cuando el tablero se reinicia, porque el tablero en marcha puede ser la versión anterior. `WHOSUP_NO_SETUP=1` omite las preguntas y `WHOSUP_NO_AUTOSTART=1` no arranca el tablero tras la instalación; con `CI` definido no ocurre ninguna de las dos cosas. Estos interruptores están apagados con valor vacío, `0`, `false`, `no` u `off`, y encendidos con cualquier otro valor. `WHOSUP_SETUP_TIMEOUT_S` cambia los 120 segundos y `WHOSUP_LANG=ko|en` fija el idioma de las preguntas (si no, coreano con una configuración regional coreana e inglés en cualquier otra). Estas variables se leen del entorno del comando de instalación, no de `.env`.

Para ver lo detectado, ejecuta la acción `autoconf` (`win-autoconf` en Windows) o `node scripts/autoconf.mjs` desde la carpeta de whosup (`--json` para JSON). Muestra cada carril con su valor y su motivo, y marca los valores en los que gana una variable de entorno. Un tablero en marcha responde `GET /api/autoconf`, y `GET /api/settings` da el origen de cada ajuste en `origins`. En `auto.json`, `summary.options` lista las opciones detectadas: `{ terminal_apps: [{ name, showing, opens_new }], agents: [] }`. `summary.cores` lista los núcleos que se leen de [apps que ejecutan su propio núcleo](#apps-que-ejecutan-su-propio-núcleo): `[{ name, app, web }]`. `summary.herdr_core` es `{ running, view_only }` para el núcleo de la app Herdr. El `cores` de primer nivel guarda lo que el tablero usa para cada uno de esos núcleos: `{ name, app?, url?, focus }`. `focus: false` significa que a la app no se le puede indicar desde fuera qué sesión mostrar en su ventana: con una `url` (el servidor local de la app responde a este ordenador sin inicio de sesión), sesión nueva, cerrar y reanudar pasan por ese servidor, y sin ella la app se da por cerrada y solo funciona cerrar; `focus: true`, o la falta de `focus` en el núcleo de la app Herdr, significa que todo funciona como en la app Herdr.

| Carril | Qué se comprueba | Qué fija | Dónde se cambia |
|---|---|---|---|
| L1 | Sistema operativo | Solo informa: herdr ejecuta las entradas `sh` en macOS y Linux y las `node` en Windows; en Windows no se ofrecen alertas del sistema | — |
| L2 | Node 22.13+ con `node:sqlite` | Si Node es más antiguo, la instalación se detiene con un aviso | Actualizar Node |
| L3 | Sesión de escritorio: SSH (`SSH_CONNECTION`, `SSH_TTY`), Windows en la sesión 0 (sin `SESSIONNAME` y número de sesión 0), Linux sin `DISPLAY`/`WAYLAND_DISPLAY` | Remoto: no se abre el navegador (`OPEN_BROWSER` 0); tampoco se traen ventanas al frente (macOS y Windows, valor `off` de `FRONT_APP`) | `OPEN_BROWSER`, `FRONT_APP`, *Terminal app* |
| L4 | App de terminal. macOS: la app que muestra herdr ahora, si no la terminal donde se escribió el comando (`TERM_PROGRAM`, o `TERM`), si no un Ghostty, iTerm, WezTerm o kitty instalado. Windows: `wt.exe` en el `PATH`. Linux: no se comprueba | macOS: trae al frente la ventana que muestra el escritorio. Si no hay ninguna, abre una en la app detectada o, en su defecto, en Terminal. Windows: usa Windows Terminal si está disponible; si no, el terminal predeterminado del sistema | first-run setup, *Terminal app*, `FRONT_APP` |
| L5 | herdr: binario, versión, desks en marcha | Solo informa; los desks de herdr se leen cuando se encuentra herdr | `HERDR_BIN_PATH`, `WHOSUP_RUNTIMES` |
| L6 | App de escritorio Herdr: socket de herdr-core (el núcleo `default`, o `HC_SESSION`), comando `herdr-app` | Solo informa; sus sesiones se leen mientras el núcleo está en marcha | `WHOSUP_RUNTIMES`, `HC_SOCKET`, `HERDR_APP_*` |
| L7 | ovis en 127.0.0.1:7317–7330 y en los puertos del registro de puentes de ovis; para cada servidor, el desk o el núcleo de herdr-core que muestra | Una dirección web por desk; las sesiones se siguen abriendo en la ventana de terminal. También se leen los núcleos de [apps que ejecutan su propio núcleo](#apps-que-ejecutan-su-propio-núcleo) | first-run setup, *Sessions open in* y las direcciones por desk; `WHOSUP_CORES` |
| L8 | `claude`, si no `codex`, en el `PATH`; la carpeta de conversaciones de Claude Code | El comando del agente para reanudar y sesión nueva; si reanudar puede encontrar conversaciones | first-run setup, comando del agente en **settings**, `AGENT_CMD` |
| L9 | Permiso de Accesibilidad de macOS (se ve cuando un clic lo necesita: restaurar una ventana minimizada, pantalla dividida) | Si falta el permiso, la pantalla dividida se marca como no disponible. El tablero muestra entonces un aviso, y otro distinto cuando se denegó el permiso de Automatización | Ajustes del Sistema → Privacidad y seguridad → Accesibilidad (Automatización para el otro); después reinicia whosup |
| L10 | Puerto libre a partir de `PORT` (4790) | Solo informa; whosup pasa solo al siguiente puerto libre | `PORT` |

---

## Requisitos

- [herdr](https://herdr.dev) 0.9.0 o superior, o herdr-core (la app de escritorio Herdr, u otra app que ejecuta su propio núcleo). Basta con uno de los dos; con ambos, se leen ambos. Solo con herdr-core, usa la [instalación independiente](#instalación-independiente). Sin ninguno, el instalador de una línea instala uno por ti (la app Herdr, la app Ovis o herdr)
- Node.js 22.13 o superior (`node:sqlite` sin flag); sin bun, sin compilación. Sin él, el instalador en macOS y Linux ofrece descargar el Node propio de whosup (sin terminal: solo con `WHOSUP_INSTALL_NODE=1`); si lo rechazas, no instala nada y dice en una línea que instales o actualices Node y lo vuelvas a ejecutar
- curl (las acciones `start`, `status` y `open` lo usan para comprobar el estado en macOS y Linux; Windows usa el `fetch` propio de Node)
- macOS, Linux o Windows 10/11 (PowerShell 5.1+, en la sesión de escritorio; ver [Windows](#windows)). El instalador de una línea y la instalación independiente son solo para macOS y Linux

---

## Qué no es whosup

whosup es principalmente un tablero para encontrar sesiones que necesitan atención y abrirlas en su terminal o app. Su ventana de sesión experimental también permite entrada local en sesiones de herdr y herdr-core, con los límites anteriores; el acceso remoto está desactivado por defecto y, si se activa, es de solo lectura salvo para los dispositivos del propietario. Herramientas relacionadas: [ovis](https://github.com/devswha/ovis) y herdr-board.

## Licencia

MIT — consulta [LICENSE](LICENSE).

---

<div align="center">

**Mira una vez. Salta al que te necesita.**

</div>
