# Auditoría de rendimiento — Score Viewer Pro

Fecha: 18/10/2026 · Alcance: `apps/score-viewer` (Expo SDK 57, RN 0.86, Hermes,
nueva arquitectura). Método: análisis estático del código, medición del bundle
web (`expo export`), pruebas en web con datos simulados y perfilado de tiempos
con los logs `[ScoreViewer]`.

---

## 1. Resumen ejecutivo

| Métrica | Antes | Después |
|---|---|---|
| Bundle web (JS) | 3.356 KB (3,4 MB) | **1.257 KB (1,3 MB)** |
| Módulos empaquetados | 2.327 | **513** |
| Iconos de lucide en bundle | biblioteca completa | solo los usados |
| Lista principal (3 páginas) | `ScrollView` con todas las filas | **`FlatList` virtualizada** |
| Textos con marquesina | `ScrollView` + 2 renders por medida, cada uno | `View` + 1 render solo si desborda |
| Reloj de frescura | re-render de toda la app cada 30 s | solo la etiqueta "hace X" |
| Refresco sin red | lista en blanco y caché borrada | **mantiene la última lista** |
| Caché de red PandaScore | ninguna | por endpoint con TTL (20 s–10 min) |

La mayor ganancia de arranque viene del bundle (–62 %) y de la virtualización:
el primer pintado de la lista ya no monta cientos de filas de las 3 páginas a la
vez. Todo son cambios JS: no se añadió ninguna dependencia nativa.

---

## 2. Cambios aplicados

### 2.1 Bundle: importar solo los iconos usados (crítico)

**Problema.** `lucide-react-native` exporta ~1.600 iconos desde su índice raíz.
Metro no hace tree-shaking por defecto, así que `import { Trophy } from
'lucide-react-native'` metía **toda la librería** en el bundle. Se verificó
buscando iconos no usados (`"airplay"`, `"aperture"`, `"banana"`) dentro del
bundle exportado: aparecían.

**Solución.** Los 31 archivos con imports de lucide se migraron a import
individual por icono:

```ts
// antes
import { Trophy, Star } from 'lucide-react-native';
// después
import Trophy from 'lucide-react-native/icons/trophy';
import Star from 'lucide-react-native/icons/star';
```

Alias usados en el codemod (iconos renombrados en lucide v1.52):
`AlertCircle -> circle-alert`, `AlertTriangle -> triangle-alert`,
`BarChart3 -> chart-column`, `CheckCircle2 -> circle-check-big`,
`Sliders -> sliders-vertical`, `Trash2 -> trash`.

**Resultado medido:** bundle web 3,4 MB → 1,3 MB; 2.327 → 513 módulos; los
iconos no usados desaparecen del bundle. En Android el bundle Hermes reduce en
la misma proporción (menos bytes que cargar/parsear al abrir la app).

### 2.2 Lista principal virtualizada (`ScoreViewerApp.tsx`)

**Problema.** El paginador horizontal montaba 3 `ScrollView` (Finalizados, En
Directo, Próximos) y dentro, todas las filas de todos los grupos. Con datos
reales (PandaScore + Football-Data) son fácilmente 100–300 filas montadas a la
vez, y cada refresco volvía a renderizarlas todas.

**Solución.** Cada página es ahora una `FlatList` cuya `data` es una entrada por
sección (favoritos o torneo):

- `listItemsByStatus` memoizado a partir de `sectionsByStatus`.
- `renderScoreItem` memoizado (`useCallback`) y grupos `React.memo`.
- `initialNumToRender={6}`, `maxToRenderPerBatch={6}`, `windowSize={7}`.
- La tira semanal pasa a `ListHeaderComponent` y los estados vacíos a
  `ListEmptyComponent`.

**Verificación (web, 162 partidos simulados):** se montaron 72 de 96 filas de
"Próximos" (6 de 8 grupos), 60 de 60 de "Finalizados" y 6 de 6 de "En Directo",
sin errores en consola. Antes se habrían montado las 162 filas.

### 2.3 `MarqueeText` reescrito (`components/MarqueeText.tsx`)

Se instancia 3 veces por fila de partido (hora + 2 equipos). Antes, cada
instancia montaba un `ScrollView` nativo y hacía `setState` en cada `onLayout`
(dos renders por texto y cientos de ScrollViews en pantalla).

- Recorte con `View` + `overflow: hidden` en lugar de `ScrollView`.
- Medidas en `useRef`; solo hay `setState` si cambia el resultado
  (`distance`/`shouldScroll`).
- `React.memo` para no repintar si no cambia el texto.
- `pointerEvents` movido a estilo (elimina el warning de deprecación en web).

### 2.4 Reloj de frescura aislado (`ScoreViewerApp.tsx`)

El intervalo de 30 s que refresca el "hace X" vivía en `ScoreViewerApp` y
re-renderizaba toda la pantalla. Ahora vive en `FreshnessText`, un componente
mínimo: el tick solo repinta esa etiqueta.

### 2.5 Red: caché por endpoint y menos peticiones repetidas (`scoreService.ts`)

- **Caché en memoria por endpoint de PandaScore** (`PANDA_ENDPOINT_CACHE`):
  - partidos terminados (`/matches/past`): 10 min;
  - próximos y ligas concretas: 2 min;
  - en directo: 20 s;
  - resto (búsquedas): 60 s.
  - No se cachean respuestas vacías (pueden aparecer partidos nuevos).
  - `forceRefresh` (refresco manual / vuelta a primer plano) salta la caché.
  La carga principal lanza hasta 13 peticiones; con la caché, los refrescos
  seguidos por cambios de favoritos o configuración reutilizan lo ya pedido.
- Timeouts por petición ya ajustados en la fase anterior (3,5 s PandaScore/VLR,
  3,5 s Football) + presupuesto de primera pintura (3,8 s).

### 2.6 Detección real de fallos de fuente y modo sin conexión

**Problema detectado en la prueba.** Las funciones de fuente devolvían `[]`
cuando fallaba la red, y la carga principal las marcaba como `ok`. Resultado:
con el móvil sin conexión, la app interpretaba "no hay partidos", dejaba la
lista en blanco y **sobrescribía la caché buena con una lista vacía**.

**Solución.**
- `fetchPandaEndpoint` devuelve `null` en fallo (red, timeout, HTTP no-ok o
  respuesta no-array). `fetchPandaScore` lanza error si **todas** las peticiones
  fallan.
- `fetchFootball` distingue "la API no respondió" de "respondió sin partidos"
  (y tiene en cuenta el fallback de LaLiga).
- `fetchLiveVlrMatches` lanza error en fallo/HTTP no-ok/Cloudflare/cooldown en
  lugar de devolver `[]`.

Con esto, los puntos de estado de fuente de la cabecera son fiables (rojo solo
cuando de verdad falló) y `ScoreViewerApp` puede aplicar la política
*stale-while-revalidate*:

- si el refresco vuelve vacío y alguna fuente falló, **se conserva la lista que
  ya estaba en pantalla** y no se actualiza la marca de "última actualización";
- tampoco se guarda una caché vacía si no hay ninguna fuente en `ok`.

**Verificación (web con VLR abortado a los 3,5 s y 162 partidos en caché):**
`[ScoreViewer] Lista pintada en 3511 ms (mantengo datos previos)` y la lista de
162 partidos siguió visible, sin errores.

### 2.7 Micro-optimizaciones

- `matchesConfigKey` y `pushSyncKey` ya no hacen `JSON.stringify` en cada
  render; están memoizados con sus dependencias reales (importante al teclear
  en los campos de token).
- La caché persistente de partidos y la carga progresiva de la fase anterior se
  mantienen (caché al instante + fuentes principales + enriquecimientos).

---

## 3. Oportunidades pendientes (priorizadas)

1. **`TournamentDetailView` → pestaña Partidos.** Sigue siendo `ScrollView` con
   un `MatchCard` por partido (un torneo grande puede tener 40–100). Migrar a
   `FlatList` o limitar a N + "ver más". Impacto: medio-alto al abrir esa
   pestaña; no afecta al arranque.
2. **`TournamentService`: carga del torneo.** La primera apertura pagina en
   serie hasta 5×100 partidos por serie y espera varias fases secuenciales
   (PandaScore → fallback → Football-Data → FotMob). La UI ya enseña la semilla
   mientras tanto, pero se puede paralelizar y acotar la ventana temporal.
   Impacto: medio (tiempo hasta datos reales del torneo).
3. **`CatalogExplorerView` y `TournamentHubView`.** `ScrollView` con todos los
   torneos/equipos; hoy los catálogos son pequeños (<100), pero si crecen
   conviene `FlatList`. Impacto: bajo hoy.
4. **Imágenes remotas.** Los logos usan `Image` de RN. `expo-image` aporta
   `cachePolicy`, `recyclingKey` (evita logos cruzados al reciclar celdas) y
   mejor memoria. Requiere rebuild nativo. Alternativa inmediata:
   `fadeDuration={0}` en Android para quitar el fundido por imagen.
5. **`formatMatchSchedule`** crea 3–4 `Date` por partido y render. Un memo por
   `startTimeIso|status` ahorraría trabajo en listas largas. Impacto: bajo.
6. **Reducir peticiones de PandaScore.** Separar "próximos/en directo"
   (críticos) de "pasados" (segunda fase) para que la primera pintura no espere
   a los resultados ya jugados. Impacto: medio; la caché actual ya recorta
   bastante.
7. **Refactor de `ScoreViewerApp`.** 2.500 líneas y ~40 estados: cualquier
   cambio de estado repinta el contenedor completo. Extraer pestañas a
   componentes con contexto/estado propio reduciría re-renders. Impacto: medio;
   trabajo de refactor.
8. **`React.memo` en `MatchRow`, `HtzCard`, `GameLogo`.** Ganancia marginal tras
   la virtualización, pero barata. Impacto: bajo.
9. **Perfilado en dispositivo.** Repetir la medición en Android con build de
   desarrollo (`npx expo run:android`) y perfiles de CPU/Hermes para validar
   los números en hardware real.

---

## 4. Cómo verificar en el móvil

- Build de desarrollo: `npx expo run:android`. En Logcat se ven:
  - `[ScoreViewer] Caché pintada (N partidos)` — arranque desde caché.
  - `[ScoreViewer] Lista pintada en X ms` — fuentes principales.
  - `[ScoreViewer] Datos completos en X ms` — con enriquecimientos.
  - `(mantengo datos previos)` — fallo de red con datos en pantalla.
- Modo avión: cerrar la app, activarlo, abrirla. Debe verse la última lista y
  los puntos de fuente en rojo, sin lista en blanco.
- Bundle: `npx expo export -p android` (o el build de EAS) y comparar el tamaño
  del bundle `.hbc`/`.js` con el de la versión anterior.
