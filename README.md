# Rumbo · GPS para coche, bici y a pie

App web instalable (PWA): se abre en el navegador del móvil y se puede añadir a la pantalla de inicio como si fuera una app.

## Qué hace

- **Ruta de A a B** en coche, en bici o a pie. A es tu ubicación por defecto; B lo buscas escribiendo.
- **Bici:** puedes elegir entre «Carril bici y calles tranquilas» o «Más directa». La app indica qué porcentaje de la ruta va por vía ciclista.
- **Navegación paso a paso:** la próxima maniobra en grande, la siguiente si está cerca, velocidad, hora de llegada y temperatura exterior. Si te sales de la ruta, la recalcula sola.
- **Indicaciones por voz** con frases cortas, en español.
- **Modo espejo:** pantalla negra, invertida para que se lea en el reflejo del parabrisas.
  - Mientras sigues el rumbo solo se ve una flecha recta enorme, sin números.
  - A menos de 300 m de un giro aparecen la flecha del giro, la cuenta atrás en metros y la calle.
  - Si va a llover, hay hielo, viento, niebla o tráfico, aparece un gran símbolo de aviso (nube con lluvia, copo de hielo…) con una palabra y cuándo o dónde.
  - «Ver normal» quita la inversión.
  - «Eje ↕ / ↔» cambia el eje de inversión, según cómo coloques el móvil.
- **Avisos que no distraen:** sale un solo aviso a la vez, por orden de importancia, se dice por voz y se oculta solo. Con el «Modo calma», en marcha solo aparecen los importantes. Avisa de:
  - **Lluvia:** cuándo empezará a llover en el punto de la ruta por el que vas a pasar.
  - **Heladas:** un aviso de riesgo cuando en la ruta baja de 3 °C, y otro de peligro cuando hay 0 °C o lluvia engelante.
  - **Viento fuerte, niebla y cambio de tiempo** en el destino.
  - **Atascos, accidentes, cortes y obras.** Necesitan una clave gratuita de TomTom (ver más abajo).
- **Simular trayecto:** recorre la ruta sin moverte, para probar la app.

## Cómo ponerla en el móvil

La geolocalización solo funciona en una dirección **https**. La forma más sencilla y gratuita es GitHub Pages:

1. Sube esta carpeta a un repositorio de GitHub.
2. En el repositorio, ve a **Settings → Pages**, elige la rama `main` y la carpeta `/ (root)`, y guarda.
3. En un minuto tendrás una dirección del tipo `https://tu-usuario.github.io/rumbo/`.
4. Ábrela en el móvil y dale permiso de ubicación.
5. Añádela a la pantalla de inicio:
   - **Android (Chrome):** menú ⋮ → «Añadir a pantalla de inicio».
   - **iPhone (Safari):** botón Compartir → «Añadir a pantalla de inicio».

Para probarla en el ordenador:

```bash
cd rumbo && python3 -m http.server 8000
```

Después abre `http://localhost:8000`. Marca «Simular trayecto» si no tienes GPS.

## Tráfico en tiempo real (opcional)

1. Crea una cuenta gratuita en my.tomtom.com y copia tu clave (API key).
2. En la app, abre el botón de ajustes (arriba a la derecha) y pega la clave en «Tráfico en tiempo real».

La clave se guarda solo en tu móvil. Sin ella, la app funciona igual pero no avisa de atascos ni accidentes.

En el mapa, las retenciones y los cortes se pintan sobre la ruta en rojo oscuro, con rayas blancas que avanzan, y una etiqueta con el retraso. Al calcular la ruta, si hay una retención, el mapa se acerca a ella unos segundos y luego vuelve a la ruta entera (si tocas el mapa, se queda donde estás). En «En tu ruta», tocar un aviso acerca el mapa a ese punto.

## Villavesas (autobuses urbanos de Pamplona)

En la pantalla principal, el botón «Villavesas cerca de ti» muestra las paradas a menos de 600 m de donde estás, con las líneas que pasan, hacia dónde van y cuánto falta para las próximas salidas.

- Toca una salida para ver por qué paradas pasa ese autobús y a qué hora llega a cada una.
- «Ir andando →» calcula la ruta a pie hasta la parada.
- Son **horarios programados**, no la posición real de los autobuses. El botón «Espera real · nº ↗» abre la página de Tiempo real de la web oficial (tuvillavesa.es) y copia el número de parada para pegarlo en su buscador. La web oficial no tiene una dirección por parada. El mismo botón sale en cada autobús de un viaje planificado y durante la navegación, mientras vas a la parada o esperas.

### De A a B en villavesa

En «Cómo vas», el modo **Villavesa** busca cómo ir de A a B en autobús urbano, saliendo ahora. Combina tramos a pie (hasta 900 m al principio y al final, y hasta 300 m en un transbordo) con hasta tres autobuses.

- Enseña hasta 4 opciones (la más rápida, la de menos transbordos y las siguientes salidas). Para cada una: a qué hora salir, a qué hora llegas y cada etapa: dónde subir, cuánto esperas, cuántas paradas y dónde bajar.
- Si andando tardas casi lo mismo, también lo dice.
- «Iniciar ruta» te guía a pie hasta la parada y te dice qué autobús coger y a qué hora. Ya en el autobús, cuenta las paradas que quedan y avisa al salir de la penúltima («Próxima parada: …, bájate ahí») y al llegar. Si hay transbordo, te lleva andando a la siguiente parada.
- La búsqueda se hace en el propio móvil (algoritmo RAPTOR, `js/transit.js`) con los mismos horarios programados. No hay datos en tiempo real.

Los horarios salen de los datos abiertos (GTFS) del Transporte Urbano Comarcal, publicados en Mobility Database. `scripts/build_villavesas.py` los convierte en `data/villavesas.json`, y una tarea de GitHub Actions (`.github/workflows/villavesas.yml`) lo repite cada día y guarda el archivo si ha cambiado. Para lanzarla a mano: pestaña Actions → «Actualizar horarios de villavesas» → Run workflow.

## Indicaciones y modo espejo

- La navegación va con un mapa en 3D: inclinado, con los edificios en volumen y girado según la marcha. Sale de OpenFreeMap (mapas vectoriales libres hechos con datos de OpenStreetMap) y se dibuja con MapLibre. El botón «3D» de la derecha lo cambia al mapa plano de siempre y vuelta. Si el móvil no puede con el 3D o no hay conexión, la app sigue con el mapa plano.
- En el mapa plano, el mapa también gira según la marcha: lo que tienes delante queda siempre arriba y tu posición va en la parte baja de la pantalla, para ver más camino. La brújula de la derecha lo cambia a «norte arriba» y vuelta. Si mueves el mapa con el dedo, «Centrar» lo devuelve a tu posición.
- Las flechas tienen una flechita blanca que recorre el trazo rojo una y otra vez (es lo que mejor se ve en el reflejo). Las rotondas se dibujan con su anillo y sus salidas como calzada gris, tu recorrido en rojo y el número de salida grande en el centro.
- En el modo espejo y en «Flechas», al llegar a menos de 300 m de una rotonda, la flecha cambia a la vista de cruce: el mapa real de la rotonda (girado para que entres por abajo y fundido a negro por los bordes) con tu recorrido en rojo, que se va dibujando una y otra vez con una flechita blanca en la punta. El número de salida aparece en grande en un círculo.
- La voz dice el nombre de la calle una sola vez, en el primer aviso. Después solo dice la maniobra («Ahora, gira a la derecha»). En las rotondas solo avisa de la salida que hay que tomar.
- Si OpenStreetMap tiene los carriles de un cruce, una rotonda o una salida, aparece una flecha por carril y se resaltan las que te sirven. La voz lo dice una vez («colócate en el carril derecho»).
- Límite de velocidad: una señal junto a tu velocidad. Si lo superas en 3 km/h o más, tu velocidad se enmarca en rojo y parpadea suavemente hasta que bajes.
- Modo espejo:
  - Lejos de la siguiente maniobra, la flecha recta queda tenue y centrada. Al acercarte gana intensidad y cambia a la flecha de la maniobra, con los carriles.
  - Cuando la voz anuncia la maniobra, el nombre de la calle aparece en grande unos segundos. A menos de 300 m aparece la cuenta atrás en grande.
  - Los cambios se hacen con transiciones suaves.
- «Flechas» abre la misma pantalla sin reflejar, solo con flechas, distancia, velocidad y avisos. Sirve con el móvil en el soporte, en vertical o en horizontal.
- Botones del modo espejo:
  - «Ver normal / Volver a espejo» invierte la imagen para que se lea bien reflejada en el cristal.
  - «Eje» cambia hacia dónde se invierte (según cómo pongas el móvil).
  - «Estirar» (×1, ×1,25 o ×1,5) alarga la imagen hacia el cristal para compensar la inclinación del parabrisas.
- El botón del sol y la luna, arriba junto a los ajustes, cambia la app entre modo oscuro y modo claro (blanco con letra negra). Por defecto va en automático: claro de día y oscuro desde la puesta de sol en tu posición. Al pulsar el botón se queda fijo; el automático se vuelve a activar en Ajustes («Tema automático»). El modo espejo sigue siempre en negro.

## Radio

- El botón de la radio (arriba en la pantalla principal y abajo durante la navegación) abre una rueda de estilos: noticias, deportes, pop, rock, clásicos, electrónica, hip-hop, latina, jazz y soul, clásica, chill y metal.
- Al tocar un estilo suena la emisora más votada de ese estilo en tu país. Si vuelves a tocarlo, pasa a la siguiente. Debajo está la lista completa. Arriba se elige el país o «Todo el mundo». Si en tu país hay pocas emisoras de un estilo, se completa con las más votadas del mundo.
- Cuando habla la voz de las indicaciones, la radio baja de volumen y vuelve a subir al terminar. En iPhone la web no puede cambiar el volumen, así que la radio se pausa un momento mientras habla la voz.
- Los botones del volante o de los auriculares (Bluetooth) sirven para pasar de emisora y para pausarla.
- Las emisoras salen de Radio Browser (radio-browser.info), una base de datos abierta que mantienen sus usuarios. Solo se usan las que emiten por https. Si una emisora no responde en 10 segundos, salta sola a la siguiente.

## Uso del modo espejo

- Usa un soporte antideslizante para el salpicadero. El texto debe quedar hacia el cristal.
- Pon el brillo al máximo y quita el brillo automático mientras lo uses. Una app web no puede cambiar el brillo de la pantalla (solo una app nativa puede), así que las primeras veces la app te lo recuerda al entrar en espejo. Si es posible, úsalo de noche o con luz baja.
- Prepara la ruta antes de arrancar. La app está pensada para no tocarla mientras conduces.
- En Android la pantalla se pone en horizontal y a pantalla completa. En iPhone no se puede bloquear el giro desde una web: gira el móvil a mano.

## Servicios que usa (gratuitos, sin cuenta)

| Para qué | Servicio |
|---|---|
| Mapa | OpenStreetMap (teselas oscurecidas con un filtro) |
| Mapa 3D de la navegación | OpenFreeMap (tiles.openfreemap.org) con MapLibre GL (`vendor/maplibre`) |
| Rutas en coche y a pie | OSRM (routing.openstreetmap.de) |
| Rutas en bici | BRouter (brouter.de); si falla, OSRM bici |
| Búsqueda de direcciones | Photon (photon.komoot.io) |
| Tiempo, lluvia y temperaturas | Open‑Meteo |
| Tráfico (opcional) | TomTom Traffic Incidents |
| Horarios de villavesas | GTFS del Transporte Urbano Comarcal (Mobility Database) |
| Radio | Radio Browser (radio-browser.info) y las propias emisoras |

Son servicios públicos pensados para un uso personal y moderado. Si la app se va a usar mucho o a publicar para otras personas, hay que pasar a servidores propios o de pago (Mapbox, MapTiler, Stadia, TomTom, HERE…). Solo cambiarían las direcciones de `js/api.js` y del mapa en `js/app.js`.

## Limitaciones conocidas

- Es una app web: si apagas la pantalla o cambias de app, el GPS se pausa. Mientras navegas, la app pide mantener la pantalla encendida.
- Los carriles y los límites de velocidad salen de OpenStreetMap y solo aparecen donde están mapeados. En Madrid hay muchos carriles; en Pamplona, todavía muy pocos. Los límites se ven en un tercio largo del recorrido, más o menos. Cualquiera puede añadirlos en openstreetmap.org (etiquetas `turn:lanes` y `maxspeed`).
- La hora de llegada en coche no tiene en cuenta el tráfico.
- La previsión del tiempo es por zonas de unos kilómetros. El aviso de hielo es preventivo: la carretera puede estar más fría que el aire en puentes y zonas de sombra.

## Estructura

```
index.html            Pantallas (planificar, navegación, avisos, modo espejo)
styles.css            Estilo (negro, rejilla de puntos, tipografía Doto, acento rojo)
js/app.js             Interfaz, GPS, navegación, voz y modo espejo
js/api.js             Búsqueda, rutas, tiempo y tráfico
js/alerts.js          Análisis del tiempo y del tráfico, y gestor de avisos
js/guide.js           Textos e iconos de las maniobras
js/geo.js             Cálculos geográficos y formatos
js/bus.js             Villavesas: paradas cercanas, salidas y recorridos
js/transit.js         Villavesas: planificador de A a B con transbordos
js/map3d.js           Mapa 3D de la navegación (MapLibre + OpenFreeMap)
js/junction.js        Vista de cruce de las rotondas en el modo espejo
js/radio.js           Radio por internet: rueda de estilos, emisoras y bajada de volumen al hablar
data/villavesas.json  Horarios de villavesas (se regenera cada día)
scripts/build_villavesas.py   Convierte el GTFS en data/villavesas.json
sw.js, manifest.webmanifest, icons/   Instalación como app
vendor/leaflet/       Librería del mapa (Leaflet 1.9.4, licencia BSD)
```
