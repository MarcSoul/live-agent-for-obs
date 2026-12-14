# Live Agent

[Tutorial de Live Agent 2.0 en YouTube](https://youtu.be/qbBl88kpals)

Live Agent 2.0 para **Windows** y **macOS**. Panel acoplable para crear y preparar escenas, añadir cámaras y audio ya configurados, dar de alta rótulos, fondos de color e imágenes y editar su posición, escala y visibilidad.

## Memoria, agenda y ayuda

El chat conserva hasta ocho intercambios recientes por cuenta y colección, incluidos los pasos verificados y las incidencias. Puedes pedir «Recuerda que en esta colección Cámara 2 es el plano general». Las notas locales se guardan en USER.md y MEMORY.md. Usa `/memoria` para leerlas y `/memoria coleccion =texto` o `/memoria usuario =texto` para reemplazarlas. Deja vacío el texto para borrar las notas de ese ámbito.

Programa una orden por voz o texto, o usa `/programar 1,3,5 19:00 | silencia el micrófono Locución`. Los días van del 1 (lunes) al 7 (domingo). También se admite `diario 19:00` o una fecha local como `2027-01-15 19:00`. Usa `/agenda` y `/agenda borrar ID` para consultar los resultados o cancelar una tarea. OBS debe estar abierto con la cuenta, el perfil y la colección correspondientes y WebSocket disponible. Una tarea omitida mientras OBS está cerrado no se dispara al volver a abrir. El disparo tiene precisión de minuto. El agente relee OBS y ejecuta los pasos guardados sin consultar al modelo a la hora del disparo.

Al arrancar OBS, el panel comprueba si hay una versión estable más reciente en GitHub. En Herramientas → Live Agent: configuración → Ayuda puedes abrir el tutorial de YouTube. Para cambiar el vídeo, actualiza el campo `url` de `public/tutorial.json` en la rama `main`. El plugin conserva el último enlace válido y consulta cambios al abrir la ayuda, como máximo una vez por hora después de una consulta correcta.

## Control desde el móvil

En **Herramientas → Live Agent: configuración**, activa el mando para la dirección de tu red local. Escanea el QR con el teléfono conectado a la misma LAN. Escribe una orden o pulsa **Activar micrófono**. Cuando aparezca **Listo**, mantén pulsado para hablar y suelta para enviar. El acceso a ChatGPT se configura en el ordenador.

## Transiciones y cámaras PTZ

Añade **Live Agent · Browser** desde el botón **+** del panel Transiciones de escena. Pide al agente que diseñe la cortinilla y defina su duración y el instante de corte. Con PTZ Controls instalado y sus presets configurados, también puedes pedir que recupere un plano guardado.

## Órdenes de voz

En **Herramientas → Live Agent: configuración**, selecciona una fuente de audio de OBS y
el idioma de la orden. Mantén pulsado **Mantén para hablar** en el panel y suelta para
transcribir y enviar la instrucción directamente. También puedes asignar
**Live Agent: Mantener para hablar** en **Ajustes → Atajos**.

Usa una fuente de micrófono dedicada si necesitas separar las órdenes de la mezcla.
Live Agent lee el audio de esa fuente durante la pulsación, sin cambiar el ruteo
del mezclador. Whisper transcribe localmente con el modelo incluido y borra el
archivo temporal al terminar. El texto se envía al mismo servicio de IA que las
órdenes escritas. Cada pulsación admite hasta 20 segundos.

En macOS, firma también `live-agent.plugin/Contents/MacOS/whisper-cli` con
Developer ID Application antes de volver a firmar el bundle y enviarlo a notarizar.

## Control de OBS (0.8.0)

Además de escenas y grafismos, puedes pedir cambios de resolución de lienzo y de salida,
FPS, perfil, colección, transición, Modo Estudio y escena en Programa. También puedes
ajustar volumen, silencio, monitorización y retardo de audio, activar filtros existentes,
cambiar la carpeta de grabación y arrancar o detener emisión, grabación, cámara virtual
y búfer de repetición cuando OBS exponga la operación.

Ejemplos: «Pon la salida a 1920 × 1080 y 60 FPS», «Ajusta el micrófono de sala a
−6 dB» o «Cambia el bitrate de vídeo a 6000 kbps». El cambio de bitrate
se aplica al perfil en modo de salida Sencillo. Los cambios de vídeo, perfil y
grabación que requieren salidas detenidas se rechazan con una explicación si hay
una salida activa. Las órdenes se aplican directamente y se comprueba el resultado
leyendo el estado de OBS.

## macOS

El instalador universal incluye el panel nativo, Node.js y Whisper para Apple Silicon e Intel. La compilación de [GitHub Actions](https://github.com/MarcSoul/live-agent-for-obs/actions/workflows/macos-release.yml) entrega un paquete para preparar la firma Developer ID y la notarización.

1. Cierra OBS y abre el instalador `.pkg`. El plugin se instala en la carpeta de plugins de OBS de tu usuario.
2. Abre OBS y activa el servidor WebSocket (puerto 4455) en **Herramientas → Ajustes del servidor WebSocket**.
3. En **Herramientas → Live Agent: configuración**, guarda la contraseña de OBS y conecta tu cuenta de ChatGPT. Las dos credenciales se guardan en el llavero de macOS.
4. Abre **Paneles → Live Agent**. Activa el Modo Estudio para preparar escenas y revisar el resultado en Previo.

## Arranque manual en Windows (panel de navegador)

1. Instala Node.js 24. Ejecuta `start-windows.cmd` y deja la ventana abierta.
2. En OBS, activa el servidor WebSocket en **Herramientas → Ajustes del servidor WebSocket**. Utiliza el puerto 4455 y activa la contraseña.
3. En **Paneles → Paneles de navegador personalizados**, añade **Live Agent** con la URL `http://127.0.0.1:47831/`. También puedes abrir esa URL en un navegador.
4. Introduce la contraseña de OBS y pulsa **Leer escenas**. Pulsa **Continuar con ChatGPT** y autoriza el uso de tu plan en el navegador predeterminado. Vuelve al panel de OBS para chatear.
5. Activa **Modo Estudio**. Prueba «Pon la escena Entrevista en previo», revisa la propuesta y pulsa **Aplicar propuesta**.

## Comandos del chat

- `/model` lista los modelos de tu cuenta. `/model <id>` selecciona uno.
- `/reasoning` muestra el ajuste activo. `/reasoning high` solicita razonamiento alto y `/reasoning default` devuelve el control al modelo. Los niveles admitidos dependen del modelo.

Live Agent conecta mediante [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) para cuentas y proyectos elegibles. El servidor local conserva la sesión de ChatGPT mediante DPAPI en Windows y en el llavero en macOS. El modelo recibe la conversación reciente y el inventario de OBS en cada consulta.

La inspección visual y las recetas forman parte del [plan de desarrollo](docs/development.md). Prueba los cambios sobre una colección de ensayo antes de utilizarlos en directo.

Ejemplo: «Crea Entrevista, añade Cámara 1, crea un rótulo Invitado con el texto Marc, muévelo a x=100 e y=800 y deja Entrevista en previo». Revisa la lista antes de aplicar. Si un paso falla, los cambios ya aplicados se conservan.

**Revisar previo con imagen** captura la escena en Previo y la envía a ChatGPT junto con la petición. Usa un modelo con visión y activa el Modo Estudio. Tras aplicar un montaje, puedes escribir «Corrige los solapes y deja el rótulo dentro del lienzo» y pulsar ese botón. Revisa y aplica cualquier corrección propuesta desde el panel.

Con **Visión automática del previo** activada, una consulta normal incluye el fotograma si hay una escena en Previo. Tras aplicar un plan, el panel vuelve a capturar el previo y muestra posibles correcciones. El operador decide si las aplica. Sin previo, la consulta normal funciona con el inventario de OBS.

## Grafismos animados

Con el Modo Estudio activo, pide «Crea una escena Entrada y prepara una cortinilla con el texto «Comenzamos en breve» con dos minutos de cuenta atrás. Déjala en previo». Puedes adjuntar un cartel PNG, JPEG o WebP de hasta 8 MB. También puedes dar una URL HTTPS pública de imagen. El panel muestra el grafismo antes de aplicarlo.

Prueba «Reduce el cartel y destaca el contador» o «Restaura la versión anterior de Entrada». Las ediciones conservan la misma fuente de navegador. También puedes pedir una pantalla de espera o un tercio inferior, con un estilo editorial o minimalista. El contador comienza al cargar el grafismo. Para reiniciarlo, actualiza la caché de la fuente de navegador desde OBS.

Deja Live Agent en marcha para que OBS pueda cargar los grafismos y los carteles locales. Los carteles quedan en el equipo y los ajustes del grafismo se conservan en la fuente de OBS. El modo de visión automática puede enviar una captura del previo a ChatGPT, como indica el panel.

## Panel nativo de Live Agent

En la edición con instalador nativo, cierra OBS y cualquier ventana de Live Agent de una versión anterior antes de actualizar. Tras volver a abrir OBS, activa su WebSocket y abre **Herramientas → Live Agent: configuración** para introducir la contraseña y autorizar ChatGPT. Abre **Paneles → Live Agent** para chatear. El instalador requiere administrador para registrar el complemento en la carpeta de plugins compartida.

Las órdenes se aplican al enviarlas. El motor conserva las comprobaciones de Modo Estudio, Programa y fuentes compartidas. El panel toma una captura del previo cuando la petición tiene contenido visual y revisa un grafismo recién aplicado si la escena afectada está en Previo. La ventana de conexión avisa de que esas capturas se envían a ChatGPT.

### Español / English

La interfaz sigue el idioma de OBS. Para el reconocimiento de voz puedes elegir Español, English o detección automática. Ambos juegos de comandos comparten la misma memoria y agenda.

Live Agent uses Spanish for Spanish OBS locales and English otherwise. Both command sets work in either interface. Select automatic speech detection to switch between languages. Chat replies follow the language of your request.

| Español | English |
|---|---|
| /ayuda | /help |
| /modelo | /model |
| /razonamiento alto | /reasoning high |
| /memoria | /memory |
| /memoria usuario =texto | /memory user =text |
| /memoria coleccion =texto | /memory collection =text |
| /agenda | /tasks |
| /agenda borrar ID | /tasks delete ID |
| /programar diario 20:30 &#124; orden | /schedule daily 20:30 &#124; command |

Scheduling uses the OBS computer's local clock. For a single date use YYYY-MM-DD HH:MM. For weekdays use 1,3,5 19:00 (Monday, Wednesday and Friday).

### Voz desde el móvil / Mobile voice

Pulsa **Activar micrófono** y concede el permiso. Cuando aparezca **Listo**, mantén pulsado para hablar y suelta para enviar. El micrófono queda silenciado entre órdenes. La sesión de audio se cierra al ocultar la página o tras un minuto sin usar la voz.

Tap **Enable microphone** and allow access. When **Ready** appears, hold to talk and release to send. The microphone is muted between commands. Audio access closes when the page is hidden or after one minute without voice input.
