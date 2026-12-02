from typing import Any, Dict, List, Tuple


def manhattan_distance(a: Tuple[float, float], b: Tuple[float, float]) -> float:
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def path_distance(start: Tuple[float, float], coords: List[Tuple[float, float]]) -> float:
    if not coords:
        return 0.0
    total = manhattan_distance(start, coords[0])
    for i in range(len(coords) - 1):
        total += manhattan_distance(coords[i], coords[i + 1])
    total += manhattan_distance(coords[-1], start)
    return round(total, 2)


def _two_opt(start: Tuple[float, float], order: List[int], coords: List[Tuple[float, float]]) -> List[int]:
    """Mejora local 2-opt para eliminar cruces y retrocesos innecesarios en bodega."""
    n = len(order)
    if n < 3:
        return order

    best = order[:]
    best_dist = path_distance(start, [coords[i] for i in best])
    improved = True
    max_iter = 200
    iters = 0

    while improved and iters < max_iter:
        improved = False
        iters += 1
        for i in range(n - 1):
            for k in range(i + 1, n):
                candidate = best[:i] + best[i : k + 1][::-1] + best[k + 1 :]
                cand_dist = path_distance(start, [coords[idx] for idx in candidate])
                if cand_dist + 1e-6 < best_dist:
                    best = candidate
                    best_dist = cand_dist
                    improved = True
    return best


def optimize_picking_sequence(
    items: List[Dict[str, Any]],
    start_x: float = 0.0,
    start_y: float = 0.0,
) -> Dict[str, Any]:
    """
    Ordena una lista de ítems de picking para minimizar pasos en el plano 2D.
    - Los ítems con rack asignado se agrupan por coordenadas del rack y se optimizan con Nearest Neighbor + 2-opt.
    - Dentro del mismo rack, se ordenan por nivel y posición.
    - Los ítems sin ubicación en rack quedan al final claramente identificados.
    """
    start = (float(start_x), float(start_y))

    located: List[Dict[str, Any]] = []
    unlocated: List[Dict[str, Any]] = []
    for item in items:
        if item.get("rack_x") is not None and item.get("rack_y") is not None:
            located.append(item)
        else:
            unlocated.append(item)

    if not located:
        ordered = []
        for idx, it in enumerate(unlocated, start=1):
            copy = dict(it)
            copy["optimized_order"] = idx
            ordered.append(copy)
        return {
            "items": ordered,
            "original_distance": 0.0,
            "optimized_distance": 0.0,
            "saved_distance": 0.0,
            "saved_percent": 0.0,
        }

    # Calcular distancia en el orden original del Excel
    orig_coords = [
        (
            float(it["rack_x"]) + float(it.get("rack_width", 1)) / 2.0,
            float(it["rack_y"]) + float(it.get("rack_height", 1)) / 2.0,
        )
        for it in located
    ]
    original_distance = path_distance(start, orig_coords)

    # Agrupar ítems por rack para visitar cada rack una sola vez
    rack_groups: Dict[int, List[Dict[str, Any]]] = {}
    rack_coords: Dict[int, Tuple[float, float]] = {}
    for it in located:
        rid = int(it["rack_id"])
        rack_groups.setdefault(rid, []).append(it)
        if rid not in rack_coords:
            rack_coords[rid] = (
                float(it["rack_x"]) + float(it.get("rack_width", 1)) / 2.0,
                float(it["rack_y"]) + float(it.get("rack_height", 1)) / 2.0,
            )

    rack_ids = list(rack_groups.keys())
    coords_list = [rack_coords[rid] for rid in rack_ids]

    # Nearest Neighbor desde el punto de inicio
    unvisited = set(range(len(rack_ids)))
    current_pos = start
    nn_order: List[int] = []
    while unvisited:
        nearest_idx = min(
            unvisited,
            key=lambda idx: (
                manhattan_distance(current_pos, coords_list[idx]),
                coords_list[idx][1],
                coords_list[idx][0],
            ),
        )
        nn_order.append(nearest_idx)
        current_pos = coords_list[nearest_idx]
        unvisited.remove(nearest_idx)

    # Mejora 2-opt
    best_order = _two_opt(start, nn_order, coords_list)
    optimized_coords = [coords_list[idx] for idx in best_order]
    optimized_distance = path_distance(start, optimized_coords)

    # Construir lista final de ítems ordenados
    ordered_items: List[Dict[str, Any]] = []
    step = 1
    for idx in best_order:
        rid = rack_ids[idx]
        group = sorted(
            rack_groups[rid],
            key=lambda x: (int(x.get("rack_level") or 1), int(x.get("rack_slot") or 1), x.get("barcode", "")),
        )
        for it in group:
            copy = dict(it)
            copy["optimized_order"] = step
            ordered_items.append(copy)
            step += 1

    for it in unlocated:
        copy = dict(it)
        copy["optimized_order"] = step
        ordered_items.append(copy)
        step += 1

    saved_distance = round(max(0.0, original_distance - optimized_distance), 2)
    saved_percent = round((saved_distance / original_distance) * 100.0, 1) if original_distance > 0 else 0.0

    return {
        "items": ordered_items,
        "original_distance": original_distance,
        "optimized_distance": optimized_distance,
        "saved_distance": saved_distance,
        "saved_percent": saved_percent,
    }
