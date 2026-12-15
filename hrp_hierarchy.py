"""hrp_hierarchy.py — HRP 真实层级树展示合同（实时 / Draft 恢复共用的小型纯函数）。

职责单一：把同一次 HRP 求解保存的 **raw** scipy linkage matrix 与 condensed
distance 转换为前端 dendrogram 消费的最小合同 ``{labels, linkage, method}``。

不是重新拟合、不是重新聚类、不是通用可视化框架：
  - 叶序重排使用 ``scipy.cluster.hierarchy.optimal_leaf_ordering(raw_Z, condensed)``，
    与 skfolio 0.20.1 ``HierarchicalRiskParity.fit`` 内部（``ordered_linkage_matrix``
    → ``leaves_list``）完全同款，保证展示叶序与本次 HRP quasi-diagonalization 一致；
  - 合并距离与树拓扑由该确定性重排决定，本模块不改变其数值含义；
  - 输入非法 / 资产数不足 / 重排失败 → None（调用方安全省略 hierarchy）。

顶层只依赖 numpy（lightweight 离线桩已覆盖）；scipy.cluster.hierarchy 仅在
build_hrp_hierarchy 完成基础输入校验后惰性导入，保证本模块与上层服务模块在
无 scipy 环境仍可导入；scipy 缺失时安全省略 hierarchy，不退回 raw linkage。
不读取数据库 / 网络 / fitted estimator，不 import optimize.py 或任何上层业务模块；
不建立框架 / 状态机 / 类。
"""

import math

import numpy as np


def linkage_method_name(value):
    """skfolio LinkageMethod 枚举 / 字符串 → 小写算法名（与 Draft builder 同源）。"""
    if value is None:
        return None
    return str(getattr(value, "value", value)).lower()


def condensed_from_square(values):
    """Draft 的 n×n 对称距离矩阵 → scipy condensed 向量（上三角按行）。

    等价于 ``scipy.spatial.distance.squareform(matrix)`` 的反向变换：只按行取上三角，
    不重算距离、不修改数值、不推断聚类。Draft builder 由 authoritative
    ``condensed_distance_`` 经 squareform 生成该矩阵，故反向取值精确还原同次 condensed
    distance（对角已归零，不参与）。行宽 / 元素非有限 → None。
    """
    if not isinstance(values, (list, tuple)):
        return None
    n = len(values)
    if n < 2:
        return None
    condensed = []
    for i in range(n):
        row = values[i]
        if not isinstance(row, (list, tuple)) or len(row) != n:
            return None
        for j in range(i + 1, n):
            cell = row[j]
            if isinstance(cell, bool) or not isinstance(cell, (int, float)):
                return None
            value = float(cell)
            if not math.isfinite(value):
                return None
            condensed.append(value)
    return condensed


def _labels_of(labels):
    """原始观测标签顺序（生成 linkage 时的列序）；资产数不足 → None。"""
    if not isinstance(labels, (list, tuple)) or len(labels) < 2:
        return None
    out = []
    for label in labels:
        if not isinstance(label, str) or not label:
            return None
        out.append(label)
    return out


def _linkage_of(raw_linkage, n):
    """校验标准 scipy linkage matrix：shape (n-1, 4)、全有限、cluster index 合法。"""
    try:
        matrix = np.asarray(raw_linkage, dtype=float)
    except (TypeError, ValueError):
        return None
    if matrix.shape != (n - 1, 4) or not np.all(np.isfinite(matrix)):
        return None
    if np.any(matrix[:, 2] < 0) or np.any(matrix[:, 3] < 2):
        return None
    for i in range(n - 1):
        for col in (0, 1):
            idx = matrix[i, col]
            if idx != int(idx) or not 0 <= int(idx) < n + i:
                return None
    return matrix


def _condensed_of(condensed_distance, n):
    """校验 condensed distance：长度 n(n-1)/2、全有限、非负。"""
    try:
        vector = np.asarray(condensed_distance, dtype=float)
    except (TypeError, ValueError):
        return None
    if vector.shape != (n * (n - 1) // 2,) or not np.all(np.isfinite(vector)):
        return None
    if np.any(vector < 0):
        return None
    return vector


def build_hrp_hierarchy(labels, raw_linkage, condensed_distance, method):
    """同次 HRP raw tree → 最小展示合同；输入非法 / 重排失败 → None。

    ``linkage`` 恒为 ``optimal_leaf_ordering`` 后的矩阵：前两列按 **cluster index**
    语义输出为 int，第 3 列为合并距离 float，第 4 列为簇规模 int；不输出 raw /
    ordered 两套、不输出 covariance 或完整 distance matrix。``labels`` 顺序恒为生成
    linkage 时的原始观测标签顺序，前端不得重排。
    """
    lab = _labels_of(labels)
    if lab is None or not isinstance(method, str) or not method:
        return None
    n = len(lab)
    raw = _linkage_of(raw_linkage, n)
    condensed = _condensed_of(condensed_distance, n)
    if raw is None or condensed is None:
        return None
    # 惰性导入：模块 / 服务层可在零第三方依赖（lightweight CI）环境导入；
    # 仅在真正构建 ordered linkage、且基础输入校验通过后才会触碰 scipy。
    try:
        from scipy.cluster.hierarchy import optimal_leaf_ordering
    except ImportError:
        return None
    try:
        ordered = optimal_leaf_ordering(raw, condensed)
    except Exception:
        return None
    if ordered.shape != (n - 1, 4) or not np.all(np.isfinite(ordered)):
        return None
    rows = []
    for i, row in enumerate(ordered):
        a, b, distance, size = (float(value) for value in row)
        if distance < 0 or size < 2:
            return None
        if a != int(a) or b != int(b) or size != int(size):
            return None
        ia, ib = int(a), int(b)
        if not 0 <= ia < n + i or not 0 <= ib < n + i:
            return None
        rows.append([ia, ib, distance, int(size)])
    return {"labels": lab, "linkage": rows, "method": method}
