# Crudzaso Delivery Ops (CDO) — MongoDB CrudActivity

Sistema de gestión de pedidos para un marketplace de productos y servicios digitales, implementado en MongoDB.

---

## Estructura del repositorio

```
crudactivity-nosql-cdo/
  README.md
  diagram/
    collection-diagram.svg
  data/
    customers.json
    sellers.json
    categories.json
    products.json
    orders.json
  scripts/
    setup.mongodb.js
  queries/
    queries.mongodb.js
```

---

## Cómo ejecutar

### 1. Levantar la base de datos y crear estructura

```bash
mongosh "mongodb://localhost:27017/cdo" scripts/setup.mongodb.js
```

### 2. Importar datos

```bash
mongoimport --db cdo --collection customers  --file data/customers.json  --jsonArray
mongoimport --db cdo --collection sellers    --file data/sellers.json    --jsonArray
mongoimport --db cdo --collection categories --file data/categories.json --jsonArray
mongoimport --db cdo --collection products   --file data/products.json   --jsonArray
mongoimport --db cdo --collection orders     --file data/orders.json     --jsonArray
```

### 3. Ejecutar consultas

```bash
mongosh "mongodb://localhost:27017/cdo" queries/queries.mongodb.js
```

---

## Diagrama de colecciones

Ver `diagram/collection-diagram.svg`.

**Colecciones:**

| Colección | Descripción |
|-----------|-------------|
| `customers` | Clientes registrados en el marketplace |
| `sellers` | Vendedores que ofrecen productos/servicios |
| `categories` | Categorías de productos |
| `products` | Productos y servicios disponibles |
| `orders` | Pedidos (contiene items, payments, fulfillment, status_history embebidos) |

**Relaciones lógicas:**
- `orders.customer_id` → `customers._id` (1:N, referencia)
- `products.seller_id` → `sellers._id` (1:N, referencia)
- `products.category_id` → `categories._id` (1:N, referencia)
- `orders.items[].product_id` → `products._id` (referencia + snapshot de precio/nombre)

---

## Decisiones de modelado (Embedding vs Referencing)

### Order → items

**Decisión: Full Embedding**

Los items son parte indivisible de un pedido. Se lee el pedido siempre con sus items (no tiene sentido uno sin el otro), por lo que embedding elimina un JOIN costoso. La atomicidad al crear el pedido es garantizada porque todo queda en un solo documento. Además, se incluye un **snapshot** de `product_name` y `unit_price` para preservar el histórico exacto del precio al momento de la compra, ya que los precios de los productos pueden cambiar en el futuro. El crecimiento es acotado: un pedido típicamente tiene entre 1 y 20 ítems.

### Order → payments

**Decisión: Full Embedding**

Los pagos son intentos asociados exclusivamente a un pedido. El patrón de acceso es siempre "dame el pedido con todos sus intentos de pago". El crecimiento es acotado (máximo 3-5 reintentos por regla de negocio). La atomicidad es crítica: aprobar un pago y cambiar el estado del pedido de CREATED a PAID debe ser una operación atómica, lo que es trivial con embedding en un documento MongoDB. Si fueran una colección separada, requeriría transacciones multi-documento.

### Order → status_history

**Decisión: Full Embedding**

El historial de estados es de escritura append-only (se agrega al array con `$push`) y se lee siempre en el contexto del pedido (auditoría). El tamaño es predecible: los estados posibles son finitos (máximo ~6 transiciones por pedido). No tiene sentido consultar el historial de estados de forma independiente al pedido.

### Product → seller

**Decisión: Full Referencing**

Un seller tiene datos propios (nombre, rating, descripción) que se actualizan independientemente y se comparten entre muchos productos. Si se embebiera el seller en cada producto, actualizar el nombre de un seller implicaría actualizar N documentos de productos (patrón de actualización costoso y propenso a inconsistencias). Con referencia, una sola actualización en `sellers` propaga el cambio globalmente. Para mostrar "productos con info del vendedor" se usa `$lookup`.

### Product → category

**Decisión: Full Referencing**

Las categorías son datos de catálogo relativamente estáticos y compartidos por muchos productos. Si se embebiera la categoría en cada producto, cambiar el nombre o descripción de una categoría sería una actualización masiva. Con referencia se mantiene una única fuente de verdad. El costo del `$lookup` es aceptable porque las consultas por categoría son operaciones de lectura, no de tiempo real.

### Order → customer

**Decisión: Referencing con duplicación controlada mínima**

El customer puede tener muchos pedidos y sus datos (email, teléfono, dirección) pueden cambiar con el tiempo. Con referencia, siempre se consulta el estado actual del cliente. No obstante, para reportes históricos o auditoría, si fuera necesario, se podría incluir un snapshot parcial del nombre del cliente en el pedido (como se hace con products). En la implementación actual se usa referencia pura, ya que el patrón de lectura más frecuente es "pedidos de un cliente" (filter by customer_id), no "mostrar nombre del cliente en cada pedido".

---

## Índices

### idx_orders_customer_date
```js
db.orders.createIndex({ customer_id: 1, created_at: -1 })
```
Optimiza la consulta A2: pedidos de un customer filtrados por rango de fecha. El orden `customer_id ASC` filtra el subset del cliente eficientemente, y `created_at DESC` ordena por más reciente primero sin sort adicional. Es compound porque ambos campos aparecen juntos en el query y sort.

### idx_orders_status_fulfillment
```js
db.orders.createIndex({ status: 1, "fulfillment.status": 1 })
```
Optimiza la consulta A3: pedidos con status=PAID y fulfillment.status=PENDING. Sin este índice se haría un collection scan completo. Al combinar ambos campos en el índice, MongoDB resuelve el query con una sola búsqueda de índice de bajo costo.

### idx_products_seller_active_price
```js
db.products.createIndex({ seller_id: 1, is_active: 1, price: 1 })
```
Optimiza la consulta A1b: productos activos por seller ordenados por precio. El orden del compound index sigue la regla ESR (Equality → Sort → Range): primero seller_id (equality), luego is_active (equality), luego price (sort). Esto permite que MongoDB use el índice tanto para el filtro como para el sort sin ordenamiento adicional en memoria.

### idx_products_category_active_price
```js
db.products.createIndex({ category_id: 1, is_active: 1, price: 1 })
```
Mismo razonamiento que el anterior pero para búsqueda por categoría (consulta A1). Se mantiene separado porque los queries de "por seller" y "por categoría" son independientes y no comparten el primer campo del índice.

### idx_products_text_search
```js
db.products.createIndex({ name: "text", description: "text" })
```
Text index compuesto en `name` y `description` para soporte de búsqueda full-text ($text operator) en la consulta A4. MongoDB asigna peso mayor al campo `name` por defecto, lo que es coherente con la relevancia esperada.

---

## Investigación

### ¿Qué es una migración en MongoDB?

Una **migración** en MongoDB es cualquier proceso controlado que modifica la estructura o el contenido de los documentos almacenados para reflejar cambios en el modelo de datos de la aplicación. A diferencia de las bases de datos relacionales donde el schema es rígido, MongoDB permite documentos con estructuras distintas en la misma colección (schema-less), lo que hace que las migraciones sean un proceso más flexible pero que requiere disciplina.

**Tipos de migración:**

- **Cambios de estructura:** Agregar, renombrar o eliminar campos en documentos existentes. Ejemplo: el campo `phone` en customers pasa a ser `phones: [String]` para admitir múltiples números. Se ejecuta con `db.customers.updateMany({}, { $rename: { "phone": "phones_legacy" } })`.

- **Backfills:** Poblar un campo nuevo en documentos que ya existen. Ejemplo: al agregar `updated_at` a `orders`, se necesita un backfill para que los pedidos existentes tengan ese campo con el valor de `created_at`. Se hace con `db.orders.updateMany({ updated_at: { $exists: false } }, [{ $set: { updated_at: "$created_at" } }])`.

- **Renombrado de campos:** Cambiar el nombre de un campo sin perder datos usando `$rename`. Debe coordinar con el código de la aplicación para que ambas versiones coexistan durante el período de transición (flag pattern).

- **Evolución de documentos:** Los documentos antiguos y nuevos pueden tener estructuras distintas. La aplicación debe manejar ambas versiones con lógica defensiva (e.g., `doc.fulfillment?.status ?? "PENDING"`). A medida que se migran todos los documentos, se puede eliminar el código de compatibilidad.

**Buenas prácticas de migración:**

1. Ejecutar primero en entorno de staging con datos reales.
2. Hacer migraciones idempotentes: si se ejecutan dos veces, no deben causar daño.
3. Respaldar la colección antes de ejecutar cambios masivos.
4. Medir el impacto en performance (las migraciones con `updateMany` sin índice en el campo de filtro pueden bloquear).
5. Versionado del estado del schema (e.g., campo `schema_version: 2` en el documento).

---

### ¿Qué es un seed?

Un **seed** es un conjunto de datos predefinidos que se insertan en la base de datos para dejarla en un estado conocido y reproducible. Su propósito es crear las condiciones necesarias para que la aplicación funcione o para que los tests puedan ejecutarse de forma confiable.

**Tipos de seeds:**

- **Datos iniciales:** Datos necesarios para que la aplicación funcione desde el inicio, como categorías, roles de usuario, configuraciones del sistema. Son datos de producción mínimos y no tienen carácter de "prueba".

- **Datos de prueba:** Datasets ficticios pero realistas que simulan escenarios de uso. Los archivos `data/*.json` de este proyecto son seeds de prueba: 5 customers, 3 sellers, 10 productos, 8 pedidos con estados y pagos variados.

- **Reproducibilidad de entornos:** Un seed garantiza que cualquier miembro del equipo que clone el repositorio y ejecute el setup pueda obtener exactamente el mismo estado de la base de datos, eliminando el "en mi máquina funciona".

**Buenas prácticas:**

- **Versionado:** Los archivos de seed se incluyen en el repositorio de código (control de versiones). Cuando cambia el modelo de datos, el seed también se actualiza en el mismo commit.

- **Entornos reproducibles:** Separar seeds por entorno: `seed.dev.json`, `seed.test.json`. Los seeds de test deben cubrir casos borde: pedidos cancelados, pagos fallidos, historial de estados incompleto.

- **Evitar inconsistencias:** El script `setup.mongodb.js` limpia las colecciones antes de importar, garantizando que no haya datos duplicados o residuales de ejecuciones anteriores.

- **Gestión de cambios en equipos:** Cuando se agrega un campo obligatorio al modelo, el seed debe actualizarse para que el validator del JSON Schema no rechace los documentos del seed. El PR que modifica el modelo debe incluir la actualización del seed en el mismo diff.

- **Seeds deterministas:** Usar IDs fijos (ObjectId pre-generados) en lugar de IDs auto-generados para que las relaciones entre documentos sean estables entre ejecuciones. Esto permite que los tests hagan assertions sobre IDs específicos.

---

## Reglas de negocio implementadas

- Un `order` pertenece a exactamente un `customer` (referencia por `customer_id`).
- Un `order` contiene uno o más `items` embebidos con snapshot de precio.
- Un `product` pertenece a un `seller` y puede pertenecer a una `category` (referencia).
- Un `order` puede tener múltiples intentos de pago (array `payments`), pero máximo uno con estado `APPROVED`.
- Estados del pedido: `CREATED → PAID → IN_PROGRESS → DELIVERED` (happy path) con derivaciones a `CANCELED` o `REFUNDED`.
- Estados de fulfillment: `PENDING → ASSIGNED → DONE` (o `FAILED`).
- Todo cambio de estado queda registrado en `status_history` con `from_status`, `to_status`, `changed_at`, `changed_by`.
