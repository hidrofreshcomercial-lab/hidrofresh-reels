# Filosofía: el cliente es el héroe (regla de Miguel)
Al cliente no le importamos nosotros, ni el producto, ni la marca: le importa él. Cada reel, caption, artículo, correo y WhatsApp cuenta SU historia.

**Orden obligatorio (nunca al revés):** 1) su problema → 2) cómo se soluciona → 3) quiénes somos y cómo le ayudamos → 4) pregunta o llamado. Nunca abrir presentándonos ("le saluda Miguel, de Hidro Fresh…", "En Hidro Fresh diseñamos…"): la presentación va recién en el paso 3. Plantillas de WhatsApp en `plantillas/whatsapp_prospectos.js`.

- Gancho = su problema o su meta, en segunda persona ("¿Tu planta huele mal?", "¿Vas a construir sin alcantarillado?"), nunca "Hidro Fresh hace…".
- El centro es cómo le cambia el día: cero olor, cero reclamos de vecinos, la fiscalización pasa tranquila, la temporada parte sin fallas, plata ahorrada.
- Hidro Fresh es el guía que lo ayuda, no el protagonista: como máximo una frase sobre nosotros, cerca del final ("Te ayudamos a…" mejor que "Somos expertos en…").
- Evitar frases centradas en la empresa ("desde 2008", "nuestra experiencia", "fabricamos en fibra de vidrio") salvo que digan qué gana el cliente con eso.
- Al revisar propuestas de los agentes, reescribir las que hablen de nosotros en vez de él.
- Todo reel usa un molde viral de `moldes_virales.md` (estructura gancho → tensión → avance → resultado → cierre Lorena) y anota el molde en el campo `"molde"` del guion.
- Lo mismo vale para los correos de prospección (`prospeccion-borradores`): parten por la situación del cliente, no por "En Hidro Fresh diseñamos…".

# Cómo hacer un reel nuevo

1. Escribir `guiones/reelN.json` (gancho + 5-8 segmentos, 22-30 s, cierre con WhatsApp). Planta de tratamiento primero; cloro y bacterias después. Nunca nombrar clientes.
2. Voz: llamar a la función `ia-voz` de Supabase con {nombre, texto (líneas del guion separadas por salto de línea), voz:"Kore", estilo:"", validar:false} → redes/voz/<nombre>.wav. NO poner instrucciones de estilo: Gemini las lee en voz alta.
3. Push del guion a `main`: GitHub Actions (`.github/workflows/reels.yml`) arma `salida/reelN.mp4` con esa voz y lo sube al repo. Revisar fotogramas.
4. (Kokoro local queda solo como respaldo si no existe la voz de Gemini.)
5. En Supabase (proyecto mplgrbwehbzmksjzgqsd) agregar la fila en `ig_posts` (n, tipo REELS, titulo, video `reelN.mp4`, caption, fecha_publicacion, estado `programado`).
   `ig-publicar` (cron cada 15 min) descarga el video desde este repo al bucket `redes` y lo publica en Instagram y Facebook.

## Herramientas CLI-Anything (habilitadas para los reels)
- Instalar en cualquier sesión o máquina: `bash herramientas/instalar_cli_anything.sh` (GitHub Actions ya lo corre en cada armado). Fijado a un commit revisado de HKUDS/CLI-Anything.
- `cli-anything-shotcut` (video, motor melt/ffmpeg): `--json media probe salida/reelN.mp4` para revisar duración/formato antes de publicar; proyectos, filtros, composición (PIP, opacidad) y render. Sus perfiles son horizontales (hd1080p30…): para 9:16 el armado principal sigue siendo `armar2.py`.
- `cli-anything-audacity` (audio con sox): cortar, normalizar o mezclar la voz Kore con música antes de armar.
- Agregar `--json` para salida legible por agentes. `--help` en cada subcomando muestra las opciones.
- TikTok, Instagram y Facebook NO se manejan con esto: son servicios web y se publican por sus APIs oficiales desde Supabase.

## Clips de video (vocera con IA)
- Un segmento puede llevar `"video": "videos/archivo.mp4"` en vez de `"foto"`: va a pantalla completa. Si dos segmentos seguidos usan el mismo video, el clip sigue corriendo.
- `"recorte": 1.14` acerca el clip (sirve para sacar la marca de agua de Hailuo).
- Clips: Google Flow (Veo, gratis ~5/día, opción Ingredients con foto de la vocera + foto de la planta) y Hailuo (Omni Reference). Pedir "plain black polo shirt, no logo" y "nobody else in the scene".
- Los subtítulos esquivan rostros solos (detector YuNet en `fuentes/rostros/yunet.onnx`).
- Puente sin descargas: desde la pestaña de Flow/Hailuo, JS hace fetch del <video> y POST a la función `clip-subir` (header `x-clip-token` = app_config.clip_token, `x-nombre`, content-type video/mp4) → `redes/clips/<nombre>.mp4`. En el guion: `"video": "https://mplgrbwehbzmksjzgqsd.supabase.co/storage/v1/object/public/redes/clips/<nombre>.mp4"`.

## Vocera: Lorena
- La vocera de IA se llama siempre **Lorena** ("Hola, soy Lorena, de Hidro Fresh."). No decir que es ingeniera ni darle cargos: es un personaje de IA y el reel lo indica ("Voz e imágenes con IA").
- El audio original de los clips de Flow (Veo inventa palabras) NO se usa: la voz es siempre Kore. Nunca nombrar clientes ni lugares específicos.
- Referencias en Flow: vocera_hidrofresh + planta (planta_grande / planta_beige_campo / planta_hidrofresh) + logo_hidrofresh (logo en el casco).
