// VectorCraft masters expressed as SVG primitives for the offline renderer.
const instrumentArtwork = {
  "base": [
    ["path", {"d":"M3 5L5 3V10M3 10H7M17 14L19 12V20M17 20H21M14 4L10 19","fill":"none","stroke":"currentColor","stroke-width":"1.9","stroke-linecap":"round","stroke-linejoin":"round"}],
    ["rect", {"x":"16.5","y":"2.5","width":"5","height":"7","rx":"2.3","fill":"none","stroke":"currentColor","stroke-width":"1.8"}],
    ["rect", {"x":"2.5","y":"13.5","width":"5","height":"7","rx":"2.3","fill":"none","stroke":"currentColor","stroke-width":"1.8"}]
  ],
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
  "mixed-fraction": [
    ["rect", {"x":"0","y":"9","width":"6","height":"5","fill":"currentColor"}],
    ["rect", {"x":"14","y":"2","width":"8","height":"5","fill":"currentColor"}],
    ["rect", {"x":"10","y":"10","width":"14","height":"2","fill":"currentColor"}],
    ["rect", {"x":"14","y":"16","width":"8","height":"6","fill":"none","stroke":"currentColor","stroke-width":"1.6"}]
  ],
  "0": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "0"]
  ],
  "1": [
    ["text", {"x": "12.5", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "1"]
  ],
  "2": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "2"]
  ],
  "3": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "3"]
  ],
  "4": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "4"]
  ],
  "5": [
    ["text", {"x": "11.65", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "5"]
  ],
  "6": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "6"]
  ],
  "7": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "7"]
  ],
  "8": [
    ["text", {"x": "11.65", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "8"]
  ],
  "9": [
    ["text", {"x": "12", "y": "18.6", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "9"]
  ],
  "ac": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "13", "fill": "currentColor"}, "AC"]
  ],
  "alpha": [
    // Original condensed lettering. The diagonal feet leave clearance at the round edge.
    ["path", { fill: "currentColor", "fill-rule": "evenodd", transform: "translate(-1.6 7.8) scale(.08 .084)",
      d: "M0 100 25 0H44L69 100H51L46 78H23L18 100ZM26 62H43L34.5 22Z " +
         "M78 0H95V84H128V100H78Z " +
         "M137 0H166Q194 0 194 32T166 65H154V100H137ZM154 16V49H164Q177 49 177 32T164 16Z " +
         "M205 0H222V41H246V0H263V100H246V57H222V100H205Z " +
         "M271 100 296 0H315L340 100H322L317 78H294L289 100ZM297 62H314L305.5 22Z" }]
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
    ["path", {"d": "M1.5 12 L7.5 4 L22.5 4 L22.5 20 L7.5 20 Z M4.1 12 L8.5 18 L20.5 18 L20.5 6 L8.5 6 Z M10.2 9.2 L11.6 7.8 L14.3 10.6 L17 7.8 L18.4 9.2 L15.7 12 L18.4 14.8 L17 16.2 L14.3 13.4 L11.6 16.2 L10.2 14.8 L12.9 12 Z", "fill-rule": "evenodd", "fill": "currentColor"}]
  ],
  "distribution": [
    ["polyline", {"points": "1.000,21.000 23.000,21.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["polyline", {"points": "1.000,18.000 4.000,17.000 6.000,14.000 8.000,8.000 10.000,4.000 12.000,3.000 14.000,4.000 16.000,8.000 18.000,14.000 20.000,17.000 23.000,18.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}]
  ],
  "divide": [
    ["text", {"x": "12", "y": "17.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "÷"]
  ],
  "down": [
    ["polygon", {"points": "4,9 5.6,7.4 12,14.6 18.4,7.4 20,9 12,18", "fill-rule": "evenodd", "fill": "currentColor", "transform": "translate(0 -0.625)"}]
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
    ["path", {"d": "M1 7 L7 7 L7 8.8 L3 8.8 L3 11.1 L6.6 11.1 L6.6 12.9 L3 12.9 L3 15.2 L7 15.2 L7 17 L1 17 Z M8 7 L10.2 7 L12.2 10.2 L14.2 7 L16.3 7 L13.2 11.9 L16.4 17 L14.2 17 L12.1 13.5 L10 17 L7.8 17 L11 11.9 Z M17.1 7 L23.1 7 L23.1 8.8 L19.1 8.8 L19.1 11.1 L22.7 11.1 L22.7 12.9 L19.1 12.9 L19.1 15.2 L23.1 15.2 L23.1 17 L17.1 17 Z", "fill-rule": "evenodd", "fill": "currentColor", "transform": "translate(-0.125 0)"}]
  ],
  "exp": [
    ["text", {"x": "0", "y": "20.8", "font-family": "Cambria Math", "font-size": "20", "font-weight": "600", "fill": "currentColor"}, "𝑒"],
    ["rect", {"x": "15", "y": "3", "width": "7", "height": "8", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "exp10": [
    ["text", {"x": "12", "y": "16.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "10.5", "fill": "currentColor"}, "×10ˣ"]
  ],
  "format": [
    // Keep both arrows off the rim and leave the wordmark on the flat centre.
    ["path", { d: "M5.5 6.4A9 9 0 0 1 18.5 6.4M15.1 5.85 18.5 6.4 18.4 3.1 M18.5 17.6A9 9 0 0 1 5.5 17.6M8.9 18.15 5.5 17.6 5.6 20.9",
      fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" }],
    ["path", { fill: "currentColor", "fill-rule": "evenodd", transform: "translate(1.29 9.2) scale(.051 .056)",
      d: "M0 0H51V16H17V43H45V59H17V100H0Z " +
         "M59 31Q59 0 89 0T119 31V69Q119 100 89 100T59 69ZM76 31V69Q76 84 89 84T102 69V31Q102 16 89 16T76 31Z " +
         "M132 0H163Q189 0 189 31Q189 52 174 59L193 100H174L158 63H149V100H132ZM149 16V47H161Q172 47 172 31T161 16Z " +
         "M204 100V0H222L242 53 262 0H280V100H264V40L248 80H236L220 40V100Z " +
         "M290 100 315 0H334L359 100H341L336 78H313L308 100ZM316 62H333L324.5 22Z " +
         "M360 0H420V16H399V100H381V16H360Z" }]
  ],
  "fraction": [
    ["path", {"d": "M8 2 L16 2 L16 7 L8 7 Z M3 11 L21 11 L21 13 L3 13 Z M8 17 L16 17 L16 22 L8 22 Z", "fill-rule": "evenodd", "fill": "currentColor"}]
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
    ["polygon", {"points": "15,4 16.6,5.6 9.4,12 16.6,18.4 15,20 6,12", "fill-rule": "evenodd", "fill": "currentColor", "transform": "translate(0.625 0)"}]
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
    ["text", {"x": "12", "y": "17.3", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "−"]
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
    ["text", {"x": "12", "y": "17.3", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "+"]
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
    ["polygon", {"points": "2,12 5,10 8,15 12,3 22,3 22,5 13.4,5 8.7,21 7,21 4,13 3,13.7", "fill-rule": "evenodd", "fill": "currentColor"}]
  ],
  "recursion": [
    ["polyline", {"points": "2.000,21.000 2.000,16.000 7.000,16.000 7.000,12.000 12.000,12.000 12.000,8.000 17.000,8.000 17.000,4.000 22.000,4.000", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round"}],
    ["circle", {"cx": "7", "cy": "16", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "12", "cy": "12", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}],
    ["circle", {"cx": "17", "cy": "8", "r": "1.2", "fill": "currentColor", "stroke": "currentColor", "stroke-width": "0"}]
  ],
  "right": [
    ["polygon", {"points": "9,4 18,12 9,20 7.4,18.4 14.6,12 7.4,5.6", "fill-rule": "evenodd", "fill": "currentColor", "transform": "translate(-0.625 0)"}]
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
    ["text", {"x": "12", "y": "17.5", "text-anchor": "middle", "font-family": "Segoe UI", "font-weight": "600", "font-size": "19", "fill": "currentColor"}, "×"]
  ],
  "tools": [
    ["circle", {"cx": "3.3", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}],
    ["circle", {"cx": "12", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}],
    ["circle", {"cx": "20.7", "cy": "12", "r": "2.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.7"}]
  ],
  "up": [
    ["polygon", {"points": "4,15 12,6 20,15 18.4,16.6 12,9.4 5.6,16.6", "fill-rule": "evenodd", "fill": "currentColor", "transform": "translate(0 0.625)"}]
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

// The manual shows the same key beside the localized instructions.
export const fractionKeyPath = instrumentArtwork.fraction[0][1].d;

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
