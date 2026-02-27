// ============================================================
// Crudzaso Delivery Ops (CDO) - Queries
// queries/queries.mongodb.js
//
// Usage: mongosh "mongodb://localhost:27017/cdo" queries/queries.mongodb.js
// ============================================================

const db = db.getSiblingDB("cdo");

// ============================================================
// A) CONSULTAS BÁSICAS (find)
// ============================================================

// A1. Productos activos por categoría, ordenados por precio ASC
print("\n--- A1: Productos activos de la categoría 'Mentorías', orden precio ASC ---");
const mentorias_id = db.categories.findOne({ slug: "mentorias" })?._id;
if (mentorias_id) {
  db.products.find(
    { category_id: mentorias_id, is_active: true },
    { name: 1, price: 1, seller_id: 1 }
  ).sort({ price: 1 }).forEach(printjson);
}

// A1b. Productos activos por seller, ordenados por precio
print("\n--- A1b: Productos activos del seller DesignPro Studio, orden precio ASC ---");
const seller1_id = db.sellers.findOne({ name: "DesignPro Studio" })?._id;
if (seller1_id) {
  db.products.find(
    { seller_id: seller1_id, is_active: true },
    { name: 1, price: 1 }
  ).sort({ price: 1 }).forEach(printjson);
}

// A2. Pedidos de un customer por rango de fecha
print("\n--- A2: Pedidos de Ana García entre 2024-06-01 y 2024-08-31 ---");
const ana_id = db.customers.findOne({ email: "ana.garcia@email.com" })?._id;
if (ana_id) {
  db.orders.find(
    {
      customer_id: ana_id,
      created_at: {
        $gte: new Date("2024-06-01"),
        $lte: new Date("2024-08-31T23:59:59Z")
      }
    },
    { status: 1, total_amount: 1, created_at: 1 }
  ).forEach(printjson);
}

// A3. Pedidos con estado PAID y fulfillment PENDING
print("\n--- A3: Pedidos con status=PAID y fulfillment.status=PENDING ---");
db.orders.find(
  { status: "PAID", "fulfillment.status": "PENDING" },
  { customer_id: 1, total_amount: 1, created_at: 1, "fulfillment.status": 1 }
).forEach(printjson);

// A4. Búsqueda de productos por texto (text index)
print("\n--- A4: Búsqueda de productos con texto 'Scrum' ---");
db.products.find(
  { $text: { $search: "Scrum" } },
  { name: 1, price: 1, score: { $meta: "textScore" } }
).sort({ score: { $meta: "textScore" } }).forEach(printjson);


// ============================================================
// B) AGGREGATIONS
// ============================================================

// B1. Total por pedido: order_id, total_items, total_amount
print("\n--- B1: Total por pedido ---");
db.orders.aggregate([
  {
    $project: {
      _id: 1,
      customer_id: 1,
      status: 1,
      total_items: { $sum: "$items.quantity" },
      total_amount: 1
    }
  },
  { $sort: { total_amount: -1 } }
]).forEach(printjson);

// B2. Top 3 productos más vendidos por cantidad
print("\n--- B2a: Top 3 productos más vendidos por cantidad ---");
db.orders.aggregate([
  { $match: { status: { $in: ["PAID", "IN_PROGRESS", "DELIVERED"] } } },
  { $unwind: "$items" },
  {
    $group: {
      _id: "$items.product_id",
      product_name: { $first: "$items.product_name" },
      total_quantity: { $sum: "$items.quantity" }
    }
  },
  { $sort: { total_quantity: -1 } },
  { $limit: 3 }
]).forEach(printjson);

// B2b. Top 3 productos más vendidos por ingresos
print("\n--- B2b: Top 3 productos más vendidos por ingresos ---");
db.orders.aggregate([
  { $match: { status: { $in: ["PAID", "IN_PROGRESS", "DELIVERED"] } } },
  { $unwind: "$items" },
  {
    $group: {
      _id: "$items.product_id",
      product_name: { $first: "$items.product_name" },
      total_revenue: { $sum: { $multiply: ["$items.quantity", "$items.unit_price"] } }
    }
  },
  { $sort: { total_revenue: -1 } },
  { $limit: 3 }
]).forEach(printjson);

// B3. Top 3 sellers por ingresos (solo pagos APPROVED)
print("\n--- B3: Top 3 sellers por ingresos (pagos APPROVED) ---");
db.orders.aggregate([
  // Solo pedidos con al menos un pago APPROVED
  { $match: { status: { $nin: ["CREATED", "CANCELED"] } } },
  { $unwind: "$items" },
  // Lookup para obtener el seller del producto
  {
    $lookup: {
      from: "products",
      localField: "items.product_id",
      foreignField: "_id",
      as: "product_info"
    }
  },
  { $unwind: "$product_info" },
  // Filtrar solo si hay pago aprobado
  {
    $match: {
      payments: { $elemMatch: { status: "APPROVED" } }
    }
  },
  {
    $group: {
      _id: "$product_info.seller_id",
      total_revenue: { $sum: { $multiply: ["$items.quantity", "$items.unit_price"] } }
    }
  },
  { $sort: { total_revenue: -1 } },
  { $limit: 3 },
  {
    $lookup: {
      from: "sellers",
      localField: "_id",
      foreignField: "_id",
      as: "seller_info"
    }
  },
  {
    $project: {
      seller_name: { $arrayElemAt: ["$seller_info.name", 0] },
      total_revenue: 1
    }
  }
]).forEach(printjson);

// B4. Clientes frecuentes (2+ pedidos pagados, total gastado)
print("\n--- B4: Clientes frecuentes (2+ pedidos pagados) ---");
db.orders.aggregate([
  { $match: { status: { $in: ["PAID", "IN_PROGRESS", "DELIVERED", "REFUNDED"] } } },
  {
    $group: {
      _id: "$customer_id",
      total_orders: { $sum: 1 },
      total_spent: { $sum: "$total_amount" }
    }
  },
  { $match: { total_orders: { $gte: 2 } } },
  { $sort: { total_spent: -1 } },
  {
    $lookup: {
      from: "customers",
      localField: "_id",
      foreignField: "_id",
      as: "customer_info"
    }
  },
  {
    $project: {
      customer_name: { $arrayElemAt: ["$customer_info.name", 0] },
      total_orders: 1,
      total_spent: 1
    }
  }
]).forEach(printjson);

// B5. Ingresos mensuales (agrupado por mes-año)
print("\n--- B5: Ingresos mensuales ---");
db.orders.aggregate([
  { $match: { payments: { $elemMatch: { status: "APPROVED" } } } },
  {
    $group: {
      _id: {
        year:  { $year: "$created_at" },
        month: { $month: "$created_at" }
      },
      total_revenue: { $sum: "$total_amount" },
      total_orders:  { $sum: 1 }
    }
  },
  { $sort: { "_id.year": 1, "_id.month": 1 } },
  {
    $project: {
      period: {
        $concat: [
          { $toString: "$_id.year" },
          "-",
          { $cond: [
            { $lt: ["$_id.month", 10] },
            { $concat: ["0", { $toString: "$_id.month" }] },
            { $toString: "$_id.month" }
          ]}
        ]
      },
      total_revenue: 1,
      total_orders: 1,
      _id: 0
    }
  }
]).forEach(printjson);

// B6. Pedidos inconsistentes
print("\n--- B6a: Pedidos con status PAID pero SIN pago APPROVED ---");
db.orders.aggregate([
  { $match: { status: "PAID" } },
  {
    $addFields: {
      approved_payments: {
        $filter: {
          input: "$payments",
          as: "p",
          cond: { $eq: ["$$p.status", "APPROVED"] }
        }
      }
    }
  },
  {
    $match: {
      $expr: { $eq: [{ $size: "$approved_payments" }, 0] }
    }
  },
  { $project: { status: 1, customer_id: 1, total_amount: 1, payments: 1 } }
]).forEach(printjson);

print("\n--- B6b: Pedidos con pago APPROVED pero estado NO corresponde ---");
db.orders.aggregate([
  {
    $addFields: {
      approved_payments: {
        $filter: {
          input: "$payments",
          as: "p",
          cond: { $eq: ["$$p.status", "APPROVED"] }
        }
      }
    }
  },
  {
    $match: {
      $expr: { $gt: [{ $size: "$approved_payments" }, 0] },
      status: { $in: ["CREATED", "CANCELED"] }
    }
  },
  { $project: { status: 1, customer_id: 1, total_amount: 1 } }
]).forEach(printjson);

print("\n=== Queries completed ===");
