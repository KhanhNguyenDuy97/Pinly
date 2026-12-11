package vn.pinly;

import java.util.Arrays;

/**
 * Bộ giải tối ưu lộ trình mở trên ma trận đường bộ có hướng (Asymmetric Open-Path TSP).
 * - Khi số điểm <= 14: dùng quy hoạch động Held-Karp tìm nghiệm tối ưu toàn cục chính xác 100%.
 * - Khi số điểm 15..45: kết hợp khởi tạo đa điểm xuất phát + tinh chỉnh 2-Opt có hướng + Or-Opt (1, 2, 3 điểm) + Swap.
 */
public final class RouteOptimizer {
 private RouteOptimizer() {}

 public static int[] solve(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  if (n <= 1) return n == 1 ? new int[]{0} : new int[0];
  if (n == 2) {
   if (fixedStart || cost[0][1] <= cost[1][0]) return new int[]{0, 1};
   return new int[]{1, 0};
  }
  if (n <= 14) {
   return solveExactHeldKarp(cost, fixedStart);
  }
  return solveHeuristic(cost, fixedStart);
 }

 // Tìm nghiệm tối ưu tuyệt đối 100% bằng quy hoạch động trên tập bit (Held-Karp).
 private static int[] solveExactHeldKarp(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  int fullMask = (1 << n) - 1;
  double[][] dp = new double[1 << n][n];
  byte[][] parent = new byte[1 << n][n];
  for (int mask = 0; mask <= fullMask; mask++) {
   Arrays.fill(dp[mask], Double.POSITIVE_INFINITY);
   Arrays.fill(parent[mask], (byte) -1);
  }

  if (fixedStart) {
   dp[1][0] = 0.0;
  } else {
   for (int i = 0; i < n; i++) dp[1 << i][i] = 0.0;
  }

  for (int mask = 1; mask <= fullMask; mask++) {
   if (fixedStart && (mask & 1) == 0) continue;
   for (int last = 0; last < n; last++) {
    double cur = dp[mask][last];
    if (cur == Double.POSITIVE_INFINITY) continue;
    int rem = fullMask ^ mask;
    while (rem != 0) {
     int bit = rem & -rem;
     int next = Integer.numberOfTrailingZeros(bit);
     int nextMask = mask | bit;
     double cand = cur + cost[last][next];
     if (cand < dp[nextMask][next]) {
      dp[nextMask][next] = cand;
      parent[nextMask][next] = (byte) last;
     }
     rem ^= bit;
    }
   }
  }

  int bestEnd = 0;
  double bestCost = Double.POSITIVE_INFINITY;
  for (int i = 0; i < n; i++) {
   if (dp[fullMask][i] < bestCost) {
    bestCost = dp[fullMask][i];
    bestEnd = i;
   }
  }

  int[] path = new int[n];
  int mask = fullMask;
  int cur = bestEnd;
  for (int idx = n - 1; idx >= 0; idx--) {
   path[idx] = cur;
   int prev = parent[mask][cur];
   mask ^= (1 << cur);
   cur = prev;
  }
  return path;
 }

 // Bộ giải đa khởi tạo + 2-Opt có hướng + Or-Opt (dời cụm 1..3 điểm) + Swap cho 15..45 điểm.
 private static int[] solveHeuristic(double[][] cost, boolean fixedStart) {
  int n = cost.length;
  int[] bestPath = null;
  double bestCost = Double.POSITIVE_INFINITY;

  int maxStart = fixedStart ? 1 : n;
  for (int start = 0; start < maxStart; start++) {
   int[] path = nearestNeighbor(cost, start);
   improveLocal(path, cost, fixedStart);
   double c = pathCost(path, cost);
   if (c < bestCost) {
    bestCost = c;
    bestPath = path;
   }
  }

  // Thử thêm khởi tạo Chèn tiết kiệm nhất (Cheapest Insertion) để tránh rơi vào tối ưu cục bộ.
  int[] insPath = cheapestInsertion(cost, fixedStart);
  improveLocal(insPath, cost, fixedStart);
  if (pathCost(insPath, cost) < bestCost) {
   bestPath = insPath;
  }

  return bestPath != null ? bestPath : nearestNeighbor(cost, 0);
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
   // Chọn cặp điểm xa nhau nhất làm 2 đầu tuyến tự nhiên.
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
     double delta;
     if (pos == 0) {
      delta = cost[node][path[0]];
     } else if (pos == len) {
      delta = cost[path[len - 1]][node];
     } else {
      delta = cost[path[pos - 1]][node] + cost[node][path[pos]] - cost[path[pos - 1]][path[pos]];
     }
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

 public static double pathCost(int[] path, double[][] cost) {
  double sum = 0.0;
  for (int i = 0; i < path.length - 1; i++) sum += cost[path[i]][path[i + 1]];
  return sum;
 }

 // Tinh chỉnh cục bộ có hướng (tôn trọng chính xác đường một chiều): 2-Opt, Or-Opt (1..3 điểm) và Swap.
 private static void improveLocal(int[] path, double[][] cost, boolean fixedStart) {
  int n = path.length;
  int minIdx = fixedStart ? 1 : 0;
  boolean improved = true;
  int rounds = 0;
  int[] trial = new int[n];

  while (improved && rounds < 40) {
   improved = false;
   rounds++;
   double curCost = pathCost(path, cost);

   // 1. 2-Opt có hướng: đảo đoạn [i..k] và kiểm tra chính xác tổng chi phí có hướng.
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

   // 2. Or-Opt: dời cụm liên tiếp 1, 2 hoặc 3 điểm sang vị trí tốt hơn.
   for (int segLen = 1; segLen <= 3; segLen++) {
    if (n <= segLen + minIdx) continue;
    for (int i = minIdx; i <= n - segLen; i++) {
     for (int dest = minIdx; dest <= n - segLen; dest++) {
      if (dest == i) continue;
      // Xây mảng thử sau khi rút đoạn [i..i+segLen-1] và chèn tại vị trí dest.
      int idx = 0;
      for (int k = 0; k < n; k++) {
       if (k >= i && k < i + segLen) continue;
       if (idx == dest) {
        for (int s = 0; s < segLen; s++) trial[idx++] = path[i + s];
       }
       trial[idx++] = path[k];
      }
      if (idx == dest) {
       for (int s = 0; s < segLen; s++) trial[idx++] = path[i + s];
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
  }
 }
}
