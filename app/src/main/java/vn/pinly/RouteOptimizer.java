package vn.pinly;

import java.util.Arrays;

/**
 * Bộ giải tối ưu lộ trình mở trên ma trận đường bộ có hướng (Asymmetric Open-Path TSP):
 * - Khi số điểm <= 15: dùng quy hoạch động Held-Karp mảng phẳng tìm nghiệm tối ưu tuyệt đối 100%.
 * - Khi số điểm 16..60: kết hợp đa khởi tạo (Nearest Neighbor mọi điểm đầu + Cheapest Insertion
 *   + Farthest Insertion) + tinh chỉnh sâu (2-Opt có hướng, Or-Opt cụm 1..4 điểm, 3-Opt, Swap)
 *   + Iterated Local Search (nhiễu Double-Bridge 4-Opt) để thoát cực tiểu cục bộ.
 */
public final class RouteOptimizer {
 private static final long MAX_HEURISTIC_TIME_MS = 450L;

 private RouteOptimizer() {}

 public static int[] solve(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  if (n <= 1) return n == 1 ? new int[]{0} : new int[0];
  if (n == 2) {
   if (fixedStart || cost[0][1] <= cost[1][0]) return new int[]{0, 1};
   return new int[]{1, 0};
  }
  if (n <= 15) {
   return solveExactHeldKarp(cost, fixedStart);
  }
  return solveHeuristic(cost, fixedStart);
 }

 // Tìm nghiệm tối ưu tuyệt đối 100% bằng quy hoạch động Held-Karp trên mảng phẳng tiết kiệm RAM.
 private static int[] solveExactHeldKarp(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  int states = 1 << n;
  int fullMask = states - 1;
  double[] dp = new double[states * n];
  byte[] parent = new byte[states * n];
  Arrays.fill(dp, Double.POSITIVE_INFINITY);
  Arrays.fill(parent, (byte) -1);

  if (fixedStart) {
   dp[n] = 0.0; // mask = 1 (bit 0), last = 0 -> index = 1 * n + 0
  } else {
   for (int i = 0; i < n; i++) {
    dp[(1 << i) * n + i] = 0.0;
   }
  }

  for (int mask = 1; mask <= fullMask; mask++) {
   if (fixedStart && (mask & 1) == 0) continue;
   int base = mask * n;
   int remBase = fullMask ^ mask;
   if (remBase == 0) continue;
   for (int last = 0; last < n; last++) {
    double cur = dp[base + last];
    if (cur == Double.POSITIVE_INFINITY) continue;
    double[] row = cost[last];
    int rem = remBase;
    while (rem != 0) {
     int bit = rem & -rem;
     int next = Integer.numberOfTrailingZeros(bit);
     int nextIdx = (mask | bit) * n + next;
     double cand = cur + row[next];
     if (cand < dp[nextIdx]) {
      dp[nextIdx] = cand;
      parent[nextIdx] = (byte) last;
     }
     rem ^= bit;
    }
   }
  }

  int bestEnd = 0;
  double bestCost = Double.POSITIVE_INFINITY;
  int fullBase = fullMask * n;
  for (int i = 0; i < n; i++) {
   if (dp[fullBase + i] < bestCost) {
    bestCost = dp[fullBase + i];
    bestEnd = i;
   }
  }

  int[] path = new int[n];
  int mask = fullMask;
  int cur = bestEnd;
  for (int idx = n - 1; idx >= 0; idx--) {
   path[idx] = cur;
   int prev = parent[mask * n + cur];
   mask ^= (1 << cur);
   cur = prev;
  }
  return path;
 }

 // Bộ giải đa khởi tạo + tinh chỉnh sâu (2-Opt + Or-Opt 1..4 + 3-Opt + Swap) + Iterated Local Search.
 private static int[] solveHeuristic(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  long deadline = System.currentTimeMillis() + MAX_HEURISTIC_TIME_MS;

  int[] bestPath = new int[n];
  for (int i = 0; i < n; i++) bestPath[i] = i;
  double bestCost = pathCost(bestPath, cost);

  // 1. Thử khởi tạo Nearest Neighbor từ mọi điểm xuất phát hợp lệ.
  int maxStart = fixedStart ? 1 : n;
  for (int start = 0; start < maxStart; start++) {
   int[] cand = nearestNeighbor(cost, start);
   improveLocal(cand, cost, fixedStart, false);
   double c = pathCost(cand, cost);
   if (c + 1e-6 < bestCost) {
    bestCost = c;
    bestPath = cand;
   }
  }

  // 2. Thử thêm Cheapest Insertion và Farthest Insertion (rất mạnh khi điểm phân bố cụm).
  int[][] extraSeeds = new int[][]{
   cheapestInsertion(cost, fixedStart),
   farthestInsertion(cost, fixedStart)
  };
  for (int[] seed : extraSeeds) {
   improveLocal(seed, cost, fixedStart, true);
   double c = pathCost(seed, cost);
   if (c + 1e-6 < bestCost) {
    bestCost = c;
    bestPath = seed;
   }
  }

  // 3. Tinh chỉnh sâu trên nghiệm tốt nhất hiện có (kèm 3-Opt).
  improveLocal(bestPath, cost, fixedStart, true);
  bestCost = pathCost(bestPath, cost);

  // 4. Iterated Local Search với bước nhảy Double-Bridge 4-Opt để thoát cực tiểu cục bộ.
  if (n >= 8) {
   int[] work = new int[n];
   long seedState = 0x9E3779B97F4A7C15L ^ (n * 1315423911L);
   for (int iter = 0; iter < 12 && System.currentTimeMillis() < deadline; iter++) {
    System.arraycopy(bestPath, 0, work, 0, n);
    seedState = doubleBridgeKick(work, fixedStart, seedState);
    improveLocal(work, cost, fixedStart, true);
    double c = pathCost(work, cost);
    if (c + 1e-6 < bestCost) {
     bestCost = c;
     System.arraycopy(work, 0, bestPath, 0, n);
    }
   }
  }

  // Kiểm tra đảo chiều toàn tuyến nếu không cố định điểm đầu (tôn trọng ma trận đường một chiều).
  if (!fixedStart) {
   int[] rev = new int[n];
   for (int i = 0; i < n; i++) rev[i] = bestPath[n - 1 - i];
   if (pathCost(rev, cost) + 1e-6 < bestCost) {
    bestPath = rev;
   }
  }

  return bestPath;
 }

 // Bước nhảy Double-Bridge 4-Opt xác định (deterministic PRNG) giúp thoát các đoạn cắt chéo phức tạp.
 private static long doubleBridgeKick(int[] path, boolean fixedStart, long state) {
  int n = path.length;
  int minStart = fixedStart ? 1 : 0;
  int span = n - minStart;
  if (span < 7) return state;

  state = xorshift64(state);
  int p1 = minStart + 1 + (int) (Math.abs(state) % Math.max(1, span / 4));
  state = xorshift64(state);
  int p2 = p1 + 1 + (int) (Math.abs(state) % Math.max(1, span / 4));
  state = xorshift64(state);
  int p3 = p2 + 1 + (int) (Math.abs(state) % Math.max(1, span / 4));
  if (p3 >= n - 1) return state;

  // Nối lại theo thứ tự [0..p1-1] + [p3..n-1] + [p2..p3-1] + [p1..p2-1]
  int[] copy = Arrays.copyOf(path, n);
  int idx = 0;
  for (int i = 0; i < p1; i++) path[idx++] = copy[i];
  for (int i = p3; i < n; i++) path[idx++] = copy[i];
  for (int i = p2; i < p3; i++) path[idx++] = copy[i];
  for (int i = p1; i < p2; i++) path[idx++] = copy[i];
  return state;
 }

 private static long xorshift64(long x) {
  x ^= (x << 13);
  x ^= (x >>> 7);
  x ^= (x << 17);
  return x == 0 ? 1L : x;
 }

 private static int[] nearestNeighbor(double[][] cost, int start) {
  int n = cost.length;
  boolean[] used = new boolean[n];
  int[] path = new int[n];
  path[0] = start;
  used[start] = true;
  int cur = start;
  for (int step = 1; step < n; step++) {
   int best = -1;
   double bestD = Double.POSITIVE_INFINITY;
   for (int j = 0; j < n; j++) {
    if (!used[j] && cost[cur][j] < bestD) {
     bestD = cost[cur][j];
     best = j;
    }
   }
   path[step] = best;
   used[best] = true;
   cur = best;
  }
  return path;
 }

 private static int[] cheapestInsertion(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  boolean[] used = new boolean[n];
  int[] path = new int[n];
  int len = 0;
  int first = 0;
  if (!fixedStart) {
   double maxD = -1;
   for (int i = 0; i < n; i++) {
    for (int j = 0; j < n; j++) {
     if (i != j && cost[i][j] > maxD) {
      maxD = cost[i][j];
      first = i;
     }
    }
   }
  }
  path[len++] = first;
  used[first] = true;

  while (len < n) {
   int bestNode = -1;
   int bestPos = 0;
   double bestDelta = Double.POSITIVE_INFINITY;
   int minPos = fixedStart ? 1 : 0;
   for (int node = 0; node < n; node++) {
    if (used[node]) continue;
    for (int pos = minPos; pos <= len; pos++) {
     double delta = insertionDelta(path, len, pos, node, cost);
     if (delta < bestDelta) {
      bestDelta = delta;
      bestNode = node;
      bestPos = pos;
     }
    }
   }
   for (int k = len; k > bestPos; k--) path[k] = path[k - 1];
   path[bestPos] = bestNode;
   used[bestNode] = true;
   len++;
  }
  return path;
 }

 // Khởi tạo Farthest Insertion: dựng khung từ các điểm biên xa nhất trước rồi chèn tối ưu vào giữa.
 private static int[] farthestInsertion(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  boolean[] used = new boolean[n];
  int[] path = new int[n];
  int first = 0, second = 1;
  double maxD = -1;
  if (fixedStart) {
   for (int j = 1; j < n; j++) {
    if (cost[0][j] > maxD) { maxD = cost[0][j]; second = j; }
   }
  } else {
   for (int i = 0; i < n; i++) {
    for (int j = 0; j < n; j++) {
     if (i != j && cost[i][j] > maxD) { maxD = cost[i][j]; first = i; second = j; }
    }
   }
  }
  path[0] = first;
  path[1] = second;
  used[first] = true;
  used[second] = true;
  int len = 2;

  while (len < n) {
   // Chọn điểm chưa dùng xa tập điểm hiện tại nhất.
   int farNode = -1;
   double maxMinDist = -1;
   for (int node = 0; node < n; node++) {
    if (used[node]) continue;
    double minD = Double.POSITIVE_INFINITY;
    for (int k = 0; k < len; k++) {
     double d = Math.min(cost[path[k]][node], cost[node][path[k]]);
     if (d < minD) minD = d;
    }
    if (minD > maxMinDist) {
     maxMinDist = minD;
     farNode = node;
    }
   }
   int bestPos = fixedStart ? 1 : 0;
   double bestDelta = Double.POSITIVE_INFINITY;
   for (int pos = fixedStart ? 1 : 0; pos <= len; pos++) {
    double delta = insertionDelta(path, len, pos, farNode, cost);
    if (delta < bestDelta) {
     bestDelta = delta;
     bestPos = pos;
    }
   }
   for (int k = len; k > bestPos; k--) path[k] = path[k - 1];
   path[bestPos] = farNode;
   used[farNode] = true;
   len++;
  }
  return path;
 }

 private static double insertionDelta(int[] path, int len, int pos, int node, double[][] cost) {
  if (pos == 0) return cost[node][path[0]];
  if (pos == len) return cost[path[len - 1]][node];
  return cost[path[pos - 1]][node] + cost[node][path[pos]] - cost[path[pos - 1]][path[pos]];
 }

 public static double pathCost(int[] path, double[][] cost) {
  double sum = 0.0;
  for (int i = 0; i < path.length - 1; i++) sum += cost[path[i]][path[i + 1]];
  return sum;
 }

 // Tinh chỉnh cục bộ có hướng: 2-Opt, Or-Opt (cụm 1..4 điểm), Swap và 3-Opt (tùy chọn).
 private static void improveLocal(int[] path, double[][] cost, boolean fixedStart, boolean enable3Opt) {
  int n = path.length;
  int minIdx = fixedStart ? 1 : 0;
  boolean improved = true;
  int rounds = 0;
  int[] trial = new int[n];

  while (improved && rounds < 45) {
   improved = false;
   rounds++;
   double curCost = pathCost(path, cost);

   // 1. 2-Opt có hướng: đảo đoạn [i..k] và kiểm tra tổng chi phí thực tế.
   for (int i = minIdx; i < n - 1; i++) {
    for (int k = i + 1; k < n; k++) {
     System.arraycopy(path, 0, trial, 0, n);
     for (int l = i, r = k; l < r; l++, r--) {
      int tmp = trial[l]; trial[l] = trial[r]; trial[r] = tmp;
     }
     double newCost = pathCost(trial, cost);
     if (newCost + 1e-6 < curCost) {
      System.arraycopy(trial, 0, path, 0, n);
      curCost = newCost;
      improved = true;
     }
    }
   }

   // 2. Or-Opt: dời cụm liên tiếp 1..4 điểm sang vị trí tốt hơn (kể cả đảo chiều cụm).
   for (int segLen = 1; segLen <= 4; segLen++) {
    if (n <= segLen + minIdx) continue;
    for (int i = minIdx; i <= n - segLen; i++) {
     for (int dest = minIdx; dest <= n - segLen; dest++) {
      if (dest == i) continue;
      for (int rev = 0; rev < (segLen > 1 ? 2 : 1); rev++) {
       int idx = 0;
       for (int k = 0; k < n; k++) {
        if (k >= i && k < i + segLen) continue;
        if (idx == dest) {
         if (rev == 0) {
          for (int s = 0; s < segLen; s++) trial[idx++] = path[i + s];
         } else {
          for (int s = segLen - 1; s >= 0; s--) trial[idx++] = path[i + s];
         }
        }
        trial[idx++] = path[k];
       }
       if (idx == dest) {
        if (rev == 0) {
         for (int s = 0; s < segLen; s++) trial[idx++] = path[i + s];
        } else {
         for (int s = segLen - 1; s >= 0; s--) trial[idx++] = path[i + s];
        }
       }
       double newCost = pathCost(trial, cost);
       if (newCost + 1e-6 < curCost) {
        System.arraycopy(trial, 0, path, 0, n);
        curCost = newCost;
        improved = true;
       }
      }
     }
    }
   }

   // 3. Swap: hoán đổi trực tiếp 2 điểm bất kỳ.
   for (int i = minIdx; i < n - 1; i++) {
    for (int j = i + 1; j < n; j++) {
     int tmp = path[i]; path[i] = path[j]; path[j] = tmp;
     double newCost = pathCost(path, cost);
     if (newCost + 1e-6 < curCost) {
      curCost = newCost;
      improved = true;
     } else {
      tmp = path[i]; path[i] = path[j]; path[j] = tmp;
     }
    }
   }

   // 4. 3-Opt (cắt 3 đoạn A | B | C | D và nối A | C | B | D) cho danh sách <= 40 điểm.
   if (enable3Opt && !improved && n >= 6 && n <= 40) {
    outer3:
    for (int i = minIdx; i < n - 3; i++) {
     for (int j = i + 1; j < n - 2; j++) {
      for (int k = j + 1; k < n - 1; k++) {
       // Đổi chỗ 2 đoạn [i..j] và [j+1..k] (giữ đúng chiều đường 1 chiều)
       int idx = 0;
       for (int p = 0; p < i; p++) trial[idx++] = path[p];
       for (int p = j + 1; p <= k; p++) trial[idx++] = path[p];
       for (int p = i; p <= j; p++) trial[idx++] = path[p];
       for (int p = k + 1; p < n; p++) trial[idx++] = path[p];
       double newCost = pathCost(trial, cost);
       if (newCost + 1e-6 < curCost) {
        System.arraycopy(trial, 0, path, 0, n);
        curCost = newCost;
        improved = true;
        break outer3;
       }
      }
     }
    }
   }
  }
 }
}
