/**
 * La aritmética del plano: lo que el dibujo acota, multiplicado.
 *
 * Es el método del computista y es el §9 del prompt de dominio ("geometría
 * derivada de cotas relacionadas"): si la planta escribe que el local mide 3,20
 * por 4,10, su superficie es 13,12 m² y su perímetro 14,60 m. No hay nada que
 * preguntar ahí, y preguntarlo es lo que el arquitecto vive como que el sistema
 * no lee. El caso que lo pide es real —Segurola 2580, seis consultas
 * `pintura.superficie_ambiente.*` sobre ambientes que se habían leído bien— y
 * la respuesta del arquitecto fue exactamente esta cuenta.
 *
 * ## Por qué esto NO mide el bbox
 *
 * La tentación obvia es sacar la superficie del rectángulo que el modelo
 * devolvió para el ambiente. **No se hace, y la razón es la peor clase de
 * error:** el recuadro que un modelo devuelve para un `ambiente` puede ser el
 * del **rótulo del local** —el textito «01 Estar/Comedor 13,12 m²»— y no el del
 * local. Medirlo da un número plausible, chiquito y equivocado, que entra al
 * cómputo, se ve razonable en la planilla y nadie mira dos veces.
 *
 * Este repo ya pagó esa lección dos veces, y las dos quedaron escritas:
 * `largoDelDibujo` en `src/lib/pipeline/procesar.ts` (el bbox de un tabique en
 * planta mide su largo **y su espesor**: leer el lado equivocado daba 0,30 m en
 * vez de 6 m) y `EJE_DE_LAMINA` en el mismo archivo (una planta no tiene
 * altura). Un número **escrito** en el plano no tiene esa ambigüedad: lo puso
 * el proyectista, y la única cuenta que se hace con él es la que cualquiera
 * haría a mano. Por eso la derivación va **arriba** de la medición gráfica en
 * la cadena de respaldo: atributo explícito → **derivación** → dato de obra →
 * medición gráfica → consulta.
 *
 * ## Qué NO hace
 *
 * - No deriva con un solo operando: media cota no es una cota (P4).
 * - No pisa lo que la entidad ya trae escrito: la documentación gana siempre.
 * - No sale de `CAMPOS_DEDUCIBLES` (RF-506): nada estructural ni de seguridad
 *   entra por acá, y la whitelist no se mantiene duplicada en este archivo.
 *
 * Módulo **hoja**: puro, sin I/O, sin DB. Solo tipos, `redondear2` /
 * `formatearNumero` y `esCampoDeducible`.
 */
import type { EntidadPersistida } from '@/lib/computo/engine';
import { formatearNumero, redondear2 } from '@/lib/computo/unidades';
import { esCampoDeducible } from '@/lib/deduccion/motor';
import type { DerivacionMedida, TipoEntidad } from '@/types/domain';

/** Cómo se nombra cada cota en el texto del método (es-AR). */
const ETIQUETA_COTA: Record<string, string> = {
  anchoM: 'ancho',
  largoM: 'largo',
  alturaM: 'altura',
  altoM: 'alto',
};

/**
 * Una cuenta que el plano habilita: qué campo sale, de qué dos cotas y cómo.
 *
 * Es una tabla y no una cascada de `if` a propósito: agregar una geometría
 * derivable es agregar una fila, y el recorrido de abajo no se toca.
 */
interface ReglaDerivacion {
  campo: string;
  operandos: [string, string];
  calcular: (a: number, b: number) => number;
  /** Arma el texto es-AR que queda como `metodo` de la derivación. */
  redactar: (a: string, b: string) => string;
}

/** Producto de dos cotas: el área de un rectángulo, dicho como se dice en obra. */
function porProducto(campo: string, operandos: [string, string], donde: string): ReglaDerivacion {
  return {
    campo,
    operandos,
    calcular: (a, b) => a * b,
    redactar: (a, b) =>
      `${ETIQUETA_COTA[operandos[0]]} ${a} m × ${ETIQUETA_COTA[operandos[1]]} ${b} m, acotados ${donde}`,
  };
}

/**
 * Las geometrías derivables, por tipo de entidad.
 *
 * Un tipo que no está acá no deriva nada, y eso es deliberado: una `boca` o un
 * `accesorio` tienen un rectángulo en el dibujo, pero ese rectángulo no es una
 * medida de arquitectura.
 */
const REGLAS: Partial<Record<TipoEntidad, readonly ReglaDerivacion[]>> = {
  ambiente: [
    porProducto('superficieM2', ['anchoM', 'largoM'], 'en la planta'),
    {
      campo: 'perimetroM',
      operandos: ['anchoM', 'largoM'],
      calcular: (a, b) => 2 * (a + b),
      redactar: (a, b) => `2 × (ancho ${a} m + largo ${b} m), acotados en la planta`,
    },
  ],
  muro: [porProducto('superficieM2', ['largoM', 'alturaM'], 'en el plano')],
  tabique: [porProducto('superficieM2', ['largoM', 'alturaM'], 'en el plano')],
};

/**
 * El valor de una cota, o `null` si no está o no es una medida.
 *
 * Mismo criterio que `leerMedida` (`hallazgos/taxonomia.ts`), reescrito acá en
 * seis líneas para que el módulo siga siendo hoja: importarlo arrastraría el
 * motor entero y las fábricas de hallazgos a una cuenta de multiplicar. Una
 * medida en cero o negativa **no es una cota**: es una lectura fallida, y
 * multiplicarla daría cero metros cuadrados con cara de dato.
 */
function cota(entidad: EntidadPersistida, campo: string): number | null {
  const valor = entidad.atributos[campo];
  const numero =
    typeof valor === 'number'
      ? valor
      : typeof valor === 'string' && valor.trim() !== ''
        ? Number(valor.replace(',', '.'))
        : NaN;
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

/**
 * Las medidas que se pueden calcular de esta entidad con lo que el plano ya
 * acota, en orden de tabla.
 *
 * Devuelve `[]` —y no un valor a medias— en cuanto falta un operando, la cota
 * no es positiva, el campo ya está escrito en la entidad o RF-506 no lo permite.
 * El que llama decide qué hacer con el resultado; acá no se escribe nada.
 */
export function derivarMedidas(entidad: EntidadPersistida): DerivacionMedida[] {
  const reglas = REGLAS[entidad.tipo];
  if (reglas === undefined) return [];

  const derivadas: DerivacionMedida[] = [];
  for (const regla of reglas) {
    // La documentación manda: lo que la entidad trae escrito no se recalcula.
    if (cota(entidad, regla.campo) !== null) continue;
    if (!esCampoDeducible(entidad.tipo, regla.campo)) continue; // RF-506

    const [campoA, campoB] = regla.operandos;
    const a = cota(entidad, campoA);
    const b = cota(entidad, campoB);
    // Con una sola cota no se deriva: la otra no se inventa, se pregunta (P4).
    if (a === null || b === null) continue;

    const valor = redondear2(regla.calcular(a, b));
    if (!Number.isFinite(valor) || valor <= 0) continue;

    derivadas.push({
      campo: regla.campo,
      valor,
      operandos: [campoA, campoB],
      metodo: regla.redactar(formatearNumero(a, 2), formatearNumero(b, 2)),
    });
  }

  return derivadas;
}

/**
 * Los campos que este tipo de entidad **podría** derivar, hayan salido o no.
 *
 * Lo usa el recompute para saber qué campo tiene que dejarle libre a la
 * derivación: un `superficieM2` que puso la medición gráfica (origen
 * `inferido`, midiendo un rectángulo que puede ser el del rótulo) no puede
 * taparle el lugar a la cuenta de dos cotas escritas, que está un escalón más
 * arriba en la cadena de respaldo.
 */
export function camposDerivables(tipo: TipoEntidad): readonly string[] {
  return (REGLAS[tipo] ?? []).map((regla) => regla.campo);
}
