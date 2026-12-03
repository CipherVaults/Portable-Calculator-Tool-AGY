// VectorCraft masters expressed as SVG primitives for the offline renderer.
const instrumentArtwork = {
  "geometry": [
    ["path", {"d":"M3 20L9 4L21 18ZM9 4L12 19","fill":"none","stroke":"currentColor","stroke-width":"1.6","stroke-linejoin":"round"}],
    ["circle", {"cx":"12","cy":"13","r":"5","fill":"none","stroke":"currentColor","stroke-width":"1.5"}]
  ],
  "graph3d": [
    ["path", {"d":"M2 14L8 5L15 8L22 4L18 14L12 20L6 19ZM2 14L9 13L15 8M6 19L12 12L18 14M8 5L9 13L12 20M12 12L22 4","fill":"none","stroke":"currentColor","stroke-width":"1.65","stroke-linejoin":"round"}]
  ],
  "database": [
    ["path", {"d": "M2 5H6V9H10V13H14V9H18V5H22V20H2Z", "fill": "none", "stroke": "currentColor", "stroke-width": "2"}],
    ["path", {"d": "M2 16H22M6 12V20M10 15V20M14 15V20M18 10V20", "fill": "none", "stroke": "currentColor", "stroke-width": "1.5"}]
  ],
  "financial": [
    ["path", {"d": "M2 8L12 3L22 8ZM3 20H21", "fill": "none", "stroke": "currentColor", "stroke-width": "2"}],
    ["path", {"d": "M5 10V17M10 10V17M14 10V17M19 10V17", "stroke": "currentColor", "stroke-width": "2"}]
  ],
  "probability": [
    ["rect", {"x": "3", "y": "3", "width": "18", "height": "18", "rx": "3", "fill": "none", "stroke": "currentColor", "stroke-width": "2"}],
    ["circle", {"cx": "7", "cy": "7", "r": "1.6", "fill": "currentColor"}],
    ["circle", {"cx": "17", "cy": "7", "r": "1.6", "fill": "currentColor"}],
    ["circle", {"cx": "12", "cy": "12", "r": "1.6", "fill": "currentColor"}],
    ["circle", {"cx": "7", "cy": "17", "r": "1.6", "fill": "currentColor"}],
    ["circle", {"cx": "17", "cy": "17", "r": "1.6", "fill": "currentColor"}]
  ],
  "battery": [
    ["rect", {"x":"2","y":"5","width":"17","height":"14","rx":"1","fill":"none","stroke":"currentColor","stroke-width":"2"}],
    ["rect", {"x":"5","y":"8","width":"11","height":"8","fill":"currentColor"}],
    ["rect", {"x":"20","y":"9","width":"2","height":"6","fill":"currentColor"}]
  ],
  "mixed-fraction": [
    ["rect", {"x":"0","y":"9","width":"6","height":"5","fill":"currentColor"}],
    ["rect", {"x":"14","y":"2","width":"8","height":"5","fill":"currentColor"}],
    ["rect", {"x":"10","y":"10","width":"14","height":"2","fill":"currentColor"}],
    ["rect", {"x":"14","y":"16","width":"8","height":"6","fill":"none","stroke":"currentColor","stroke-width":"1.6"}]
  ],
  "0": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "0"]
  ],
  "1": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "1"]
  ],
  "2": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "2"]
  ],
  "3": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "3"]
  ],
  "4": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "4"]
  ],
  "5": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "5"]
  ],
  "6": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "6"]
  ],
  "7": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "7"]
  ],
  "8": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "8"]
  ],
  "9": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "9"]
  ],
  "ac": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "AC"]
  ],
  "alpha": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "10.5", "fill": "currentColor"}, "ALPHA"]
  ],
  "back": [
    ["polyline", {"points": "10.000,4.000 3.000,10.000 10.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "4.000,10.000 15.000,10.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,10.000 15.868,10.076 16.710,10.302 17.500,10.670 18.214,11.170 18.830,11.786 19.330,12.500 19.698,13.290 19.924,14.132 20.000,15.000 19.924,15.868 19.698,16.710 19.330,17.500 18.830,18.214 18.214,18.830 17.500,19.330 16.710,19.698 15.868,19.924 15.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,20.000 8.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "calculate": [
    ["polyline", {"points": "2.000,7.000 11.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "6.500,2.000 6.500,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,7.000 22.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "3.000,15.000 10.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "10.000,15.000 3.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,17.000 22.000,17.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,21.000 22.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "capture": [
    ["polyline", {"points": "1.000,7.000 1.000,2.000 7.000,2.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,2.000 23.000,2.000 23.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "23.000,17.000 23.000,22.000 17.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "7.000,22.000 1.000,22.000 1.000,17.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["rect", {"x": "5", "y": "8", "width": "14", "height": "9", "fill": "none", "stroke": "currentColor", "stroke-width": "1.65"}],
    ["circle", {"cx": "12", "cy": "12", "r": "2", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}]
  ],
  "catalog": [
    ["polyline", {"points": "1.000,4.000 5.000,4.000 12.000,7.000 19.000,4.000 23.000,4.000 23.000,18.000 19.000,18.000 12.000,21.000 5.000,18.000 1.000,18.000 1.000,4.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "12.000,7.000 12.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "clip": [
    ["polyline", {"points": "2.000,7.000 2.000,2.000 7.000,2.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "10.000,2.000 14.000,2.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,2.000 22.000,2.000 22.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "22.000,10.000 22.000,14.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "2.000,10.000 2.000,14.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "2.000,17.000 2.000,22.000 7.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polygon", {"points": "11.000,10.000 22.000,15.000 17.000,16.000 20.000,22.000 17.000,23.000 14.000,17.000 11.000,21.000", "fill": "currentColor"}]
  ],
  "close": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, ")"]
  ],
  "comma": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, ","]
  ],
  "conic": [
    ["polyline", {"points": "5.000,20.000 20.000,3.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "18.800,16.000 18.279,16.586 17.517,16.997 16.543,17.215 15.394,17.233 14.115,17.049 12.754,16.672 11.365,16.115 10.000,15.400 8.712,14.554 7.550,13.610 6.559,12.605 5.777,11.576 5.235,10.563 4.952,9.606 4.940,8.740 5.200,8.000 5.721,7.414 6.483,7.003 7.457,6.785 8.606,6.767 9.885,6.951 11.246,7.328 12.635,7.885 14.000,8.600 15.288,9.446 16.450,10.390 17.441,11.395 18.223,12.424 18.765,13.437 19.048,14.394 19.060,15.260 18.800,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "15", "cy": "14", "r": "1", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "9", "cy": "10", "r": "1", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "cos": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "cos"]
  ],
  "cycle": [
    ["polyline", {"points": "3.012,12.581 3.131,11.641 3.373,10.720 3.736,9.831 4.215,8.987 4.802,8.198 5.490,7.476 6.269,6.832 7.128,6.274 8.055,5.810 9.037,5.446 10.061,5.188 11.111,5.039 12.175,5.002 13.235,5.076 14.279,5.261 15.290,5.554 16.256,5.951 17.162,6.447", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,3.000 17.000,7.000 12.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "20.988,11.419 20.869,12.359 20.627,13.280 20.264,14.169 19.785,15.013 19.198,15.802 18.510,16.524 17.731,17.168 16.872,17.726 15.945,18.190 14.963,18.554 13.939,18.812 12.889,18.961 11.825,18.998 10.765,18.924 9.721,18.739 8.710,18.446 7.744,18.049 6.838,17.553", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "7.000,21.000 7.000,17.000 12.000,17.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "decimal": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "."]
  ],
  "delete": [
    ["polygon", {"points": "1.000,12.000 7.000,4.000 23.000,4.000 23.000,20.000 7.000,20.000", "fill": "currentColor"}],
    ["polyline", {"points": "9.000,8.000 17.000,16.000", "fill": "none", "stroke": "var(--face-glyph-cutout)", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,8.000 9.000,16.000", "fill": "none", "stroke": "var(--face-glyph-cutout)", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "distribution": [
    ["polyline", {"points": "1.000,21.000 23.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "1.000,18.000 4.000,17.000 6.000,14.000 8.000,8.000 10.000,4.000 12.000,3.000 14.000,4.000 16.000,8.000 18.000,14.000 20.000,17.000 23.000,18.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "divide": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "÷"]
  ],
  "down": [
    ["polyline", {"points": "4.000,8.000 12.000,17.000 20.000,8.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "dyna": [
    ["polyline", {"points": "2.000,5.000 22.000,5.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "7", "cy": "5", "r": "2.5", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["polyline", {"points": "2.000,12.000 22.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "16", "cy": "12", "r": "2.5", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["polyline", {"points": "2.000,19.000 22.000,19.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "10", "cy": "19", "r": "2.5", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "equation": [
    ["polyline", {"points": "2.000,4.000 8.000,12.000 2.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "9.000,7.000 14.000,7.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "9.000,12.000 14.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,4.000 22.000,4.000 22.000,20.000 17.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "exe": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "10.5", "fill": "currentColor"}, "EXE"]
  ],
  "exp": [
    ["text", {"x": "0", "y": "20.8", "font-family": "Cambria Math", "font-size": "20", "font-weight": "600", "fill": "currentColor"}, "𝑒"],
    ["rect", {"x": "15", "y": "3", "width": "7", "height": "8", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "exp10": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "10.5", "fill": "currentColor"}, "×10ˣ"]
  ],
  "format": [
    ["polyline", {"points": "4.830,6.439 5.427,5.780 6.079,5.180 6.780,4.645 7.524,4.180 8.305,3.787 9.117,3.472 9.953,3.235 10.806,3.079 11.668,3.006 12.534,3.016 13.395,3.108 14.245,3.283 15.075,3.539 15.881,3.872 16.654,4.282 17.388,4.764 18.078,5.315 18.718,5.929", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "15.000,4.000 19.000,6.000 19.000,2.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "19.277,17.428 18.685,18.105 18.036,18.722 17.335,19.274 16.590,19.756 15.805,20.163 14.988,20.492 14.146,20.742 13.286,20.908 12.414,20.990 11.540,20.988 10.669,20.901 9.809,20.730 8.968,20.477 8.153,20.143 7.370,19.732 6.627,19.247 5.929,18.692 5.282,18.071", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "9.000,20.000 5.000,18.000 5.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["text", {"x": "1.5", "y": "13.161999999999999", "font-family": "Bahnschrift", "font-size": "5.8", "font-weight": "600", "fill": "currentColor"}, "FORMAT"]
  ],
  "fraction": [
    ["rect", {"x": "6", "y": "2", "width": "12", "height": "6", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["polyline", {"points": "2.000,12.000 22.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["rect", {"x": "6", "y": "16", "width": "12", "height": "6", "fill": "none", "stroke": "currentColor", "stroke-width": "1.65"}]
  ],
  "graph": [
    ["polyline", {"points": "2.000,12.000 22.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "8.000,2.000 8.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "1.000,20.000 5.000,11.000 7.000,6.000 10.000,5.000 12.000,7.000 14.000,13.000 17.000,14.000 19.000,10.000 22.000,2.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "home": [
    ["polyline", {"points": "2.000,11.000 12.000,3.000 22.000,11.000 22.000,21.000 2.000,21.000 2.000,11.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "inequality": [
    ["polyline", {"points": "11.000,5.000 3.000,11.000 11.000,17.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "3.000,20.000 12.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "16.000,8.000 21.000,12.000 16.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "left": [
    ["polyline", {"points": "16.000,4.000 7.000,12.000 16.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "matrix": [
    ["polyline", {"points": "7.000,2.000 2.000,2.000 2.000,22.000 7.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "17.000,2.000 22.000,2.000 22.000,22.000 17.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["rect", {"x": "7", "y": "6", "width": "3", "height": "3", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "14", "y": "6", "width": "3", "height": "3", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "7", "y": "15", "width": "3", "height": "3", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "14", "y": "15", "width": "3", "height": "3", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "minus": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "−"]
  ],
  "next": [
    ["polyline", {"points": "21.000,3.000 21.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "11.000,4.000 18.000,12.000 11.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "2.000,12.000 18.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "ok": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "OK"]
  ],
  "on": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "ON"]
  ],
  "open": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "("]
  ],
  "page-down": [
    ["polyline", {"points": "3.000,3.000 12.000,12.000 21.000,3.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "3.000,12.000 12.000,21.000 21.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "page-up": [
    ["polyline", {"points": "3.000,12.000 12.000,3.000 21.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "3.000,21.000 12.000,12.000 21.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "param": [
    ["circle", {"cx": "12", "cy": "12", "r": "8.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}],
    ["polyline", {"points": "12.000,12.000 20.000,6.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "12", "cy": "12", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["polyline", {"points": "15.195,9.593 15.281,9.712 15.363,9.834 15.441,9.960 15.513,10.088 15.581,10.219 15.645,10.352 15.703,10.487 15.756,10.625 15.804,10.764 15.847,10.905 15.885,11.047 15.917,11.191 15.945,11.336 15.966,11.482 15.983,11.628 15.994,11.775 15.999,11.922 15.999,12.070", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "paste": [
    ["rect", {"x": "3", "y": "3", "width": "13", "height": "15", "fill": "none", "stroke": "currentColor", "stroke-width": "1.65"}],
    ["rect", {"x": "9", "y": "8", "width": "13", "height": "14", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "plus": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "+"]
  ],
  "power": [
    ["rect", {"x": "2", "y": "10", "width": "11", "height": "11", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "16", "y": "3", "width": "6", "height": "6", "fill": "none", "stroke": "currentColor", "stroke-width": "1.65"}]
  ],
  "prev": [
    ["polyline", {"points": "3.000,3.000 3.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "13.000,4.000 6.000,12.000 13.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "6.000,12.000 22.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "radical": [
    ["polyline", {"points": "1.000,13.000 5.000,12.000 8.000,19.000 12.000,4.000 23.000,4.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["rect", {"x": "14", "y": "9", "width": "8", "height": "9", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "recursion": [
    ["polyline", {"points": "2.000,21.000 2.000,16.000 7.000,16.000 7.000,12.000 12.000,12.000 12.000,8.000 17.000,8.000 17.000,4.000 22.000,4.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "7", "cy": "16", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "12", "cy": "12", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "17", "cy": "8", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "right": [
    ["polyline", {"points": "8.000,4.000 17.000,12.000 8.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "settings": [
    ["polyline", {"points": "1.000,5.000 23.000,5.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "1.000,12.000 23.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "1.000,19.000 23.000,19.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "16", "cy": "5", "r": "2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "7", "cy": "12", "r": "2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "14", "cy": "19", "r": "2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "shift": [
    ["polygon", {"points": "3.000,12.000 12.000,2.000 21.000,12.000 15.000,12.000 15.000,22.000 9.000,22.000 9.000,12.000", "fill": "currentColor"}]
  ],
  "sin": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "sin"]
  ],
  "spreadsheet": [
    ["rect", {"x": "2", "y": "3", "width": "20", "height": "18", "fill": "none", "stroke": "currentColor", "stroke-width": "1.65"}],
    ["polyline", {"points": "2.000,9.000 22.000,9.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "2.000,15.000 22.000,15.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "9.000,3.000 9.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "16.000,9.000 16.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "square": [
    ["rect", {"x": "2", "y": "9", "width": "11", "height": "12", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["text", {"x": "14", "y": "8.790000000000001", "font-family": "Segoe UI", "font-size": "11", "font-weight": "600", "fill": "currentColor"}, "2"]
  ],
  "statistics": [
    ["polyline", {"points": "2.000,2.000 2.000,22.000 23.000,22.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["rect", {"x": "5", "y": "12", "width": "3", "height": "7", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "11", "y": "5", "width": "3", "height": "14", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["rect", {"x": "17", "y": "9", "width": "3", "height": "10", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "tan": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "tan"]
  ],
  "times": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "×"]
  ],
  "tools": [
    ["circle", {"cx": "3.3", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}],
    ["circle", {"cx": "12", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}],
    ["circle", {"cx": "20.7", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}]
  ],
  "up": [
    ["polyline", {"points": "4.000,16.000 12.000,7.000 20.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "var-x": [
    ["text", {"x": "0", "y": "12.13", "font-family": "Cambria Math", "font-size": "17", "font-weight": "600", "fill": "currentColor"}, "𝑥"],
    ["text", {"x": "0", "y": "19.675", "font-family": "Segoe UI", "font-size": "7.5", "font-weight": "600", "fill": "currentColor"}, "θ,T,Y"]
  ],
  "variable": [
    ["polyline", {"points": "10.000,4.000 22.000,4.000 22.000,20.000 10.000,20.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "7.000,8.000 2.000,12.000 7.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "2.000,12.000 12.000,12.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "14.000,8.000 19.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "19.000,8.000 14.000,16.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ]
};

const instrumentSvgNamespace = ["http", "://www.w3.org/2000/svg"].join("");

export function drawInstrumentGlyph(id) {
  const svg = document.createElementNS(instrumentSvgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attrs, label] of instrumentArtwork[id] || []) {
    const shape = document.createElementNS(instrumentSvgNamespace, tag);
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
    if (label) shape.textContent = label;
    svg.append(shape);
  }
  return svg;
}
