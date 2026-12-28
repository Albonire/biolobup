# Biolo-bUP

Simulador web de antropometría para practicar con dos modelos adultos ficticios. Usa React, TypeScript, Three.js y Vite. Las mallas, las ilustraciones y las fuentes se sirven desde el proyecto.

## Ejecución local

Usa Node.js 22.12 o posterior, npm y un navegador con WebGL 2. En la carpeta del proyecto ejecuta `npm ci` para instalar las dependencias y `npm run dev` para iniciar el servidor de desarrollo. La terminal muestra la dirección local.

- `npm test` comprueba la escala de ambas mallas, su formato, el sombreado precalculado, las secciones del cuerpo, el refinado de la malla y la validación de los instrumentos.
- `npm run build` comprueba los tipos y genera el sitio estático en `dist/`.
- `npm run preview` sirve la compilación local.
- `npm run sculpt` regenera `public/woman.bin` y `public/man.bin` a partir de las mallas base de `models/source/`. Acepta `woman` o `man` para procesar un solo modelo y tarda unos segundos por modelo.

## Práctica

Selecciona un modelo y sigue las indicaciones. Puedes practicar una medición individual desde el menú. En pantallas pequeñas, el botón «Paso n/6» del encabezado abre la secuencia, el selector de modelo y el reinicio.

Cada medición muestra sus subpasos en el panel, con el actual resaltado, y una lupa de lectura en la esquina de la escena cuando el instrumento está en su sitio: la escala del tallímetro junto al tope, la pantalla de la báscula, la esfera del plicómetro o el cruce de la cinta. Las manos del examinador sostienen cada instrumento.

1. Estatura (Frankfurt, tope, inspirar, leer): toca la cabeza, arrastra el mentón o el punto azul hasta nivelar la mirada y confirma la postura. Baja el tope, sobre el que descansa la mano del examinador, hasta la coronilla. Pulsa «Pedir inspiración»: la inspiración profunda endereza la columna y el tope sube unos milímetros, como describe NHANES. La lectura se registra en inspiración máxima. Mientras se alinea la cabeza y durante la inspiración, el modelo mira al frente.
2. Peso (cero, subir, centrar, esperar, leer): pulsa «CERO» en la báscula. El dedo del examinador pulsa la tecla y la pantalla marca 0,0 antes de que el modelo suba. Arrastra el torso hasta centrar el indicador y suelta. Espera a que la lectura se estabilice.
3. El pliegue tricipital tiene cinco subpasos, como en el protocolo:
   1. Marcar: desliza el marcador por detrás del brazo derecho hasta el punto medio entre acromion y olécranon y pulsa «Marcar punto medio». Un lápiz dermográfico dibuja la cruz.
   2. Pellizcar: arrastra la mano izquierda del examinador hasta la guía de 2 cm por encima de la cruz (o usa «Bajar/Subir la mano»). Al soltarla allí, el pulgar y el índice cierran el pliegue y lo separan del músculo.
   3. Aplicar: arrastra el plicómetro abierto, pulsa «Acercar» o usa las flechas hasta que las mordazas abarquen el pliegue sobre la cruz, perpendiculares a él.
   4. Esperar: suelta el mango. La aguja baja mientras la grasa se comprime y se asienta en unos 3 segundos.
   5. Leer: una lupa muestra la esfera de frente, sin paralaje, con divisiones de 0,2 mm. Registra el espesor al 0,1 mm.

   El botón principal no avanza mientras la mano no esté a 2 cm o las mordazas estén fuera de la marca.
4. Cintura (palpar, rodear, tensar, espirar, leer): pulsa «Palpar referencias». La vista gira hacia el costado derecho y la mano del examinador localiza la última costilla y la cresta ilíaca y marca el punto medio. Después la cinta rodea la cintura desde el cruce, sujeta con ambas manos. Arrástrala en vertical hasta la marca y tira hacia la derecha para tensarla o hacia la izquierda para aflojarla. Toca la cinta ajustada para iniciar la espiración y lee al final.
5. Cadera (rodear, tensar, nivelar, leer): ajusta la altura y la tensión de la cinta en la zona más prominente de los glúteos y pulsa «Comprobar horizontalidad». La vista da una vuelta completa alrededor del cuerpo antes de la lectura.
6. Brazo (marca, rodear, tensar, leer): la cruz del pliegue tricipital marca el punto medio. Ajusta la cinta a esa altura con el brazo relajado.

Los ojos de ambos modelos siguen el puntero por toda la página, con pequeñas sacadas y un parpadeo al cambiar de objetivo; el cuello acompaña parte del giro y los párpados siguen la mirada vertical. Mientras el examinador trabaja, el modelo mira lo que hace: el dedo sobre la báscula, la mano en el costado o la cinta al rodearlo. Toda la visita ocurre en una sola escena: al cambiar de medición, la cámara viaja del encuadre anterior al nuevo mientras los instrumentos salientes se retiran y los nuevos entran. El modelo se dibuja de los pies a la cabeza al llegar y está de pie sobre una plataforma graduada que gira con él; el arco macizo del aro señala su frente.

Arrastra el fondo para girar la vista. Para ampliar, usa la rueda del ratón, dos dedos o los botones de zoom. La alineación de la cabeza fija la vista de perfil. El icono del ojo permite ocultar las guías y los controles azules. La vista ampliada, la pausa de los movimientos de reposo y la visibilidad de las guías se conservan entre mediciones durante la sesión. Pulsa Esc para salir de la vista ampliada.

También puedes usar los botones de ajuste y los deslizadores del panel. Con el instrumento enfocado, usa las flechas verticales para ajustar su altura y Mayús para avanzar de 0,1 en 0,1 cm. Las flechas horizontales giran la vista cuando el foco está en la escena. En el pliegue, las flechas verticales suben y bajan la mano e Intro pellizca cuando está a 2 cm; mientras colocas el plicómetro, las flechas lo desplazan (Mayús para pasos finos, Alt para girar la vista) e Intro mide cuando está centrado.

El navegador guarda las mediciones completadas de cada modelo. La medida registrada viaja desde el panel hasta su lugar en la secuencia, donde queda anotada, y, en los teléfonos compatibles con sonido activado, una vibración breve acompaña los aciertos y los errores. El registro y el cierre de la sesión muestran una ficha ilustrada: el modelo de frente con cada medida señalada a su altura real. Pasa el puntero por una fila para resaltarla en el dibujo; el círculo discontinuo del pliegue indica que se toma en la cara posterior del brazo. Debajo aparecen el IMC y los cocientes cintura/cadera y cintura/estatura cuando están las medidas necesarias. El registro se puede descargar como CSV. Estos índices son solo aritmética: la aplicación no los interpreta. Reiniciar pide confirmación, indica cuántas medidas se borrarán y elimina solo el progreso del modelo seleccionado. El CSV se descarga como `biolo-bup_antropometria_mujer.csv` o `biolo-bup_antropometria_hombre.csv`. El progreso guardado con el nombre anterior de la aplicación se recupera al abrirla.

## Modelos y alcance

Las mallas adaptan la base HM08, las proporciones y los pesos de [MakeHuman Community](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data), publicados bajo [CC0](https://www.makehumancommunity.org/mpfb/faq/build_other_chargen.html). Se ajustaron la postura, la indumentaria, el cabello y las dimensiones para la práctica.

`scripts/sculpt.ts` aplica un segundo ajuste a esas mallas base. En el hombre define la mandíbula, el mentón, el arco superciliar, la nuez y el contorno del cuello, esculpe el torso descubierto (pectorales, clavículas, deltoides, bíceps, tríceps, esternocleidomastoideo, recto abdominal y surco espinal), crea un corte de pelo corto con raya lateral, degradado alrededor de la oreja y nacimiento irregular, y marca la zona de la barba. La capa de pelo flota 0,7 mm sobre el cuero cabelludo y la oclusión de la piel se calcula sin ella, para que el nacimiento del pelo quede limpio de perfil. En su borde, la capa toma el sombreado de la piel que tiene debajo y el sombreador las funde en un degradado con trazos de pelo corto. Antes de esculpir, `stitch` cose las uniones en T abiertas de la malla base (cuello y muñecas). En la mujer redondea y llena el busto (unión suave del tórax con una esfera, sin doblar el ribete del top) y añade una capa de cabello bajo el recogido. En ambos modelos hornea la oclusión ambiental con rayos (`three-mesh-bvh`), la curvatura y la máscara de las uñas de los pies en cada vértice. El sombreador usa esos datos para los pliegues, las sombras de contacto, el trazo del cabello, las cejas, los labios y la textura del tejido.

Los archivos de `references/` conservan los retratos de la versión anterior y no se distribuyen con la aplicación.

Al cargar un modelo, `src/refine.ts` subdivide en el navegador las aristas largas de la piel sobre una superficie curva, con más detalle donde se levanta el pliegue, para que los contornos se vean lisos de cerca sin aumentar la descarga. Los perímetros de referencia cambian menos de 0,4 cm.

El visor usa geometría 3D para los instrumentos y detecta los puntos de contacto del ratón o el dedo mediante rayos desde la cámara. Cada pieza se mueve en los ejes que corresponden al ejercicio. La respiración, la mirada, el parpadeo y el paso sobre la plataforma se animan mediante deformación de la malla. Las manos del examinador se generan por procedimiento a partir de un campo de distancia con signo, en un Web Worker para no bloquear la interfaz; la mano izquierda pellizca el pliegue desde arriba y por detrás, con el antebrazo subiendo hacia el examinador para no atravesar la espalda, y la derecha sostiene el plicómetro por los mangos con el antebrazo hacia abajo. El sombreador levanta el pliegue de la piel. En las demás mediciones, una mano descansa sobre el tope del tallímetro, un dedo pulsa la tecla de cero, dos manos sujetan la cinta junto al cruce y otra palpa el costado. La cinta se enrolla alrededor del cuerpo desde el extremo cero al aparecer. Ambas, junto con el plicómetro, proyectan sombras suaves sobre el brazo. El visor respeta la preferencia de movimiento reducido.

La cinta sigue la envolvente convexa de la sección horizontal de cada malla. Las lecturas intermedias varían con la posición y la tensión. Los valores de referencia de `src/protocol.ts`, la respiración, el equilibrio y el pliegue son simulaciones didácticas. El programa no mide personas reales ni interpreta resultados clínicos.

La subida del tope con la inspiración se fija en 3 mm con fines didácticos; NHANES solo indica que el tope sube ligeramente. La guía adapta [OMS STEPS, mediciones físicas](https://www.who.int/docs/default-source/ncds/ncd-surveillance/steps/part3-section5.pdf) para estatura, peso, cintura y cadera, el [manual de antropometría NHANES III de los CDC](https://wwwn.cdc.gov/nchs/Data/Nhanes3/Manuals/anthro.pdf) para el perímetro del brazo y el [manual de antropometría NHANES 2007](https://wwwn.cdc.gov/nchs/data/nhanes/public/2007/manuals/manual_an.pdf) (sección 3.4.9) para el pliegue tricipital con plicómetro Holtain. Las ilustraciones son orientativas.
