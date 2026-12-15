# AntroLab

Simulador web de antropometría para practicar con dos modelos adultos ficticios. Usa React, TypeScript, Three.js y Vite. Las mallas, las ilustraciones y las fuentes se sirven desde el proyecto.

## Ejecución local

Usa Node.js 22.12 o posterior, npm y un navegador con WebGL 2. En la carpeta del proyecto ejecuta `npm ci` para instalar las dependencias y `npm run dev` para iniciar el servidor de desarrollo. La terminal muestra la dirección local.

- `npm test` comprueba la escala de ambas mallas, su formato, el sombreado precalculado, las secciones del cuerpo y la validación de los instrumentos.
- `npm run build` comprueba los tipos y genera el sitio estático en `dist/`.
- `npm run preview` sirve la compilación local.
- `npm run sculpt` regenera `public/woman.bin` y `public/man.bin` a partir de las mallas base de `models/source/`. Acepta `woman` o `man` para procesar un solo modelo y tarda unos segundos por modelo.

## Práctica

Selecciona un modelo y sigue las indicaciones. Puedes practicar una medición individual desde el menú. En pantallas pequeñas, el botón con el número de paso abre la secuencia y el selector de modelo.

1. Toca la cabeza, arrastra el mentón o el punto azul hasta nivelar la mirada y confirma la postura. Baja el carro del tallímetro hasta que el tope toque la coronilla.
2. Pulsa «CERO» en la báscula. Cuando el modelo suba, arrastra el torso hasta centrar el indicador y suelta. Espera a que la lectura se estabilice.
3. El pliegue tricipital tiene cinco subpasos, como en el protocolo:
   1. Marcar: desliza el marcador por detrás del brazo derecho hasta el punto medio entre acromion y olécranon y pulsa «Marcar punto medio». Un lápiz dermográfico dibuja la cruz.
   2. Pellizcar: arrastra la mano izquierda del examinador hasta la guía de 2 cm por encima de la cruz (o usa «Bajar/Subir la mano»). Al soltarla allí, el pulgar y el índice cierran el pliegue y lo separan del músculo.
   3. Aplicar: arrastra el plicómetro abierto, pulsa «Acercar» o usa las flechas hasta que las mordazas abarquen el pliegue sobre la cruz, perpendiculares a él.
   4. Esperar: suelta el mango. La aguja baja mientras la grasa se comprime y se asienta en unos 3 segundos.
   5. Leer: una lupa muestra la esfera de frente, sin paralaje, con divisiones de 0,2 mm. Registra el espesor al 0,1 mm.

   El botón principal no avanza mientras la mano no esté a 2 cm o las mordazas estén fuera de la marca.
4. Arrastra la cinta en vertical hasta el nivel de la cintura. Tira hacia la derecha para tensarla o hacia la izquierda para aflojarla. Toca la cinta ajustada para iniciar la espiración.
5. Ajusta la altura y la tensión de la cinta en la zona más prominente de la cadera.
6. Repite el ajuste de la cinta a la altura del punto medio del brazo derecho relajado.

Arrastra el fondo para girar la vista. Para ampliar, usa la rueda del ratón, dos dedos o los botones de zoom. La alineación de la cabeza fija la vista de perfil. El icono del ojo permite ocultar las guías y los controles azules. La vista ampliada, la pausa de los movimientos de reposo y la visibilidad de las guías se conservan entre mediciones durante la sesión. Pulsa Esc para salir de la vista ampliada.

También puedes usar los botones de ajuste y los deslizadores del panel. Con el instrumento enfocado, usa las flechas verticales para ajustar su altura y Mayús para avanzar de 0,1 en 0,1 cm. Las flechas horizontales giran la vista cuando el foco está en la escena. En el pliegue, las flechas verticales suben y bajan la mano e Intro pellizca cuando está a 2 cm; mientras colocas el plicómetro, las flechas lo desplazan (Mayús para pasos finos, Alt para girar la vista) e Intro mide cuando está centrado.

El navegador guarda las mediciones completadas de cada modelo. Un aviso confirma cada registro y, en los teléfonos compatibles con sonido activado, una vibración breve acompaña los aciertos y los errores. El registro muestra el IMC y los cocientes cintura/cadera y cintura/estatura cuando están las medidas necesarias, y se puede descargar como CSV. Estos índices son solo aritmética: la aplicación no los interpreta. Reiniciar elimina solo el progreso del modelo seleccionado.

## Modelos y alcance

Las mallas adaptan la base HM08, las proporciones y los pesos de [MakeHuman Community](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data), publicados bajo [CC0](https://www.makehumancommunity.org/mpfb/faq/build_other_chargen.html). Se ajustaron la postura, la indumentaria, el cabello y las dimensiones para la práctica.

`scripts/sculpt.ts` aplica un segundo ajuste a esas mallas base. En el hombre define la mandíbula, el mentón, el arco superciliar, la nuez y el contorno del cuello, crea un corte de pelo corto con raya lateral y nacimiento irregular, y marca la zona de la barba. En la mujer redondea y llena el busto (unión suave del tórax con una esfera, sin doblar el ribete del top) y añade una capa de cabello bajo el recogido. En ambos modelos hornea la oclusión ambiental con rayos (`three-mesh-bvh`), la curvatura y la máscara de las uñas de los pies en cada vértice. El sombreador usa esos datos para los pliegues, las sombras de contacto, el trazo del cabello, las cejas, los labios y la textura del tejido.

Los archivos de `references/` conservan los retratos de la versión anterior y no se distribuyen con la aplicación.

El visor usa geometría 3D para los instrumentos y detecta los puntos de contacto del ratón o el dedo mediante rayos desde la cámara. Cada pieza se mueve en los ejes que corresponden al ejercicio. La respiración, la mirada, el parpadeo y el paso sobre la plataforma se animan mediante deformación de la malla. Las manos del examinador se generan por procedimiento a partir de un campo de distancia con signo, en un Web Worker para no bloquear la interfaz; la mano izquierda pellizca el pliegue, que el sombreador levanta de la piel, y la derecha sostiene el plicómetro por los mangos. Ambas, junto con el plicómetro, proyectan sombras suaves sobre el brazo. El visor respeta la preferencia de movimiento reducido.

La cinta sigue la envolvente convexa de la sección horizontal de cada malla. Las lecturas intermedias varían con la posición y la tensión. Los valores de referencia de `src/protocol.ts`, la respiración, el equilibrio y el pliegue son simulaciones didácticas. El programa no mide personas reales ni interpreta resultados clínicos.

La guía adapta [OMS STEPS, mediciones físicas](https://www.who.int/docs/default-source/ncds/ncd-surveillance/steps/part3-section5.pdf) para estatura, peso, cintura y cadera, el [manual de antropometría NHANES III de los CDC](https://wwwn.cdc.gov/nchs/Data/Nhanes3/Manuals/anthro.pdf) para el perímetro del brazo y el [manual de antropometría NHANES 2007](https://wwwn.cdc.gov/nchs/data/nhanes/public/2007/manuals/manual_an.pdf) (sección 3.4.9) para el pliegue tricipital con plicómetro Holtain. Las ilustraciones son orientativas.
