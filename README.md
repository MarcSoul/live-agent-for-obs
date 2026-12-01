# Live Agent

Disponible para **Windows** y en preparación para **macOS**. Panel acoplable para crear y preparar escenas, añadir cámaras y audio ya configurados, dar de alta rótulos, fondos de color e imágenes y editar su posición, escala y visibilidad.

## Órdenes de voz (0.9.0)

En **Herramientas → Live Agent: conexión**, selecciona una fuente de audio de OBS y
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

## macOS (versión preliminar)

El paquete universal incluye el panel nativo y Node.js para Apple Silicon e Intel. Se compila en [GitHub Actions](https://github.com/MarcSoul/live-agent-for-obs/actions/workflows/macos-release.yml) y el ZIP de pruebas aparece como artefacto tras pasar las comprobaciones. El artefacto de CI usa firma ad hoc y está pendiente de firma Developer ID y notarización para distribución pública.

1. Cierra OBS, descomprime el ZIP y copia `live-agent.plugin` en `~/Library/Application Support/obs-studio/plugins/`.
2. Abre OBS y activa el servidor WebSocket (puerto 4455) en **Herramientas → Ajustes del servidor WebSocket**.
3. En **Herramientas → Live Agent: conexión**, guarda la contraseña de OBS y conecta tu cuenta de ChatGPT. Las dos credenciales se guardan en el llavero de macOS.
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

Con el Modo Estudio activo, pide «Crea una escena Entrada y prepara una cortinilla estilo Black Note para The Night Band con dos minutos de cuenta atrás. Déjala en previo». Puedes adjuntar un cartel PNG, JPEG o WebP de hasta 8 MB. También puedes dar una URL HTTPS pública de imagen. El panel muestra el grafismo antes de aplicarlo.

Prueba «Reduce el cartel y destaca el contador» o «Restaura la versión anterior de Entrada». Las ediciones conservan la misma fuente de navegador. También puedes pedir una pantalla de espera o un tercio inferior, con estilos Black Note, Editorial y Minimal. El contador comienza al cargar el grafismo. Para reiniciarlo, actualiza la caché de la fuente de navegador desde OBS.

Deja Live Agent en marcha para que OBS pueda cargar los grafismos y los carteles locales. Los carteles quedan en el equipo y los ajustes del grafismo se conservan en la fuente de OBS. El modo de visión automática puede enviar una captura del previo a ChatGPT, como indica el panel.

## Panel nativo de Live Agent

En la edición con instalador nativo, cierra OBS y cualquier ventana de Live Agent de una versión anterior antes de actualizar. Tras volver a abrir OBS, activa su WebSocket y abre **Herramientas → Live Agent: conexión** para introducir la contraseña y autorizar ChatGPT. Abre **Paneles → Live Agent** para chatear. El instalador requiere administrador para registrar el complemento en la carpeta de plugins compartida.

Las órdenes se aplican al enviarlas. El motor conserva las comprobaciones de Modo Estudio, Programa y fuentes compartidas. El panel toma una captura del previo cuando la petición tiene contenido visual y revisa un grafismo recién aplicado si la escena afectada está en Previo. La ventana de conexión avisa de que esas capturas se envían a ChatGPT.
